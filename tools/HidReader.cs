// Read-only Windows HID game-controller reader for SC Control Assistant.
// Opens joystick/gamepad/multi-axis HID interfaces with shared read access (never exclusive, never writes)
// and prints one JSON line per change to stdout. Exits when stdin closes.
using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using Microsoft.Win32.SafeHandles;

public static class ScHidReader
{
    [StructLayout(LayoutKind.Sequential)]
    struct SP_DEVICE_INTERFACE_DATA { public int cbSize; public Guid InterfaceClassGuid; public int Flags; public IntPtr Reserved; }
    [StructLayout(LayoutKind.Sequential)]
    struct HIDD_ATTRIBUTES { public int Size; public ushort VendorID; public ushort ProductID; public ushort VersionNumber; }
    [StructLayout(LayoutKind.Sequential)]
    struct HIDP_CAPS
    {
        public ushort Usage, UsagePage, InputReportByteLength, OutputReportByteLength, FeatureReportByteLength;
        [MarshalAs(UnmanagedType.ByValArray, SizeConst = 17)] public ushort[] Reserved;
        public ushort NumberLinkCollectionNodes, NumberInputButtonCaps, NumberInputValueCaps, NumberInputDataIndices,
            NumberOutputButtonCaps, NumberOutputValueCaps, NumberOutputDataIndices,
            NumberFeatureButtonCaps, NumberFeatureValueCaps, NumberFeatureDataIndices;
    }

    [DllImport("hid.dll")] static extern void HidD_GetHidGuid(out Guid guid);
    [DllImport("hid.dll")] static extern bool HidD_GetAttributes(SafeFileHandle device, ref HIDD_ATTRIBUTES attributes);
    [DllImport("hid.dll")] static extern bool HidD_GetPreparsedData(SafeFileHandle device, out IntPtr data);
    [DllImport("hid.dll")] static extern bool HidD_FreePreparsedData(IntPtr data);
    [DllImport("hid.dll")] static extern bool HidD_GetProductString(SafeFileHandle device, byte[] buffer, int length);
    [DllImport("hid.dll")] static extern int HidP_GetCaps(IntPtr data, ref HIDP_CAPS caps);
    [DllImport("hid.dll")] static extern int HidP_GetButtonCaps(int type, byte[] caps, ref ushort length, IntPtr data);
    [DllImport("hid.dll")] static extern int HidP_GetValueCaps(int type, byte[] caps, ref ushort length, IntPtr data);
    [DllImport("hid.dll")] static extern int HidP_GetUsages(int type, ushort page, ushort link, ushort[] usages, ref int length, IntPtr data, byte[] report, int reportLength);
    [DllImport("hid.dll")] static extern int HidP_GetUsageValue(int type, ushort page, ushort link, ushort usage, out int value, IntPtr data, byte[] report, int reportLength);
    [DllImport("hid.dll")] static extern int HidP_MaxUsageListLength(int type, ushort page, IntPtr data);
    [DllImport("setupapi.dll", SetLastError = true)] static extern IntPtr SetupDiGetClassDevs(ref Guid guid, IntPtr enumerator, IntPtr parent, int flags);
    [DllImport("setupapi.dll", SetLastError = true)] static extern bool SetupDiEnumDeviceInterfaces(IntPtr set, IntPtr info, ref Guid guid, int index, ref SP_DEVICE_INTERFACE_DATA data);
    [DllImport("setupapi.dll", SetLastError = true, CharSet = CharSet.Unicode)] static extern bool SetupDiGetDeviceInterfaceDetail(IntPtr set, ref SP_DEVICE_INTERFACE_DATA data, IntPtr detail, int size, out int required, IntPtr info);
    [DllImport("setupapi.dll")] static extern bool SetupDiDestroyDeviceInfoList(IntPtr set);
    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)] static extern SafeFileHandle CreateFile(string name, uint access, uint share, IntPtr security, uint disposition, uint flags, IntPtr template);

    const int HIDP_STATUS_SUCCESS = 0x00110000;
    const uint GENERIC_READ = 0x80000000, SHARE_RW = 3, OPEN_EXISTING = 3;

    class ValueInput { public ushort Page, Link, Usage; public int Min, Max, Bits; public int Slot; }
    class Device
    {
        public int Id; public string Path, Name; public ushort Vid, Pid, Usage;
        public IntPtr Data; public SafeFileHandle Handle; public int ReportLength; public int ButtonCount; public int MaxUsages;
        public List<ushort> ButtonLinks = new List<ushort>();
        public List<ValueInput> Values = new List<ValueInput>();
        public ValueInput Hat;
        public Dictionary<int, HashSet<int>> ButtonsByReport = new Dictionary<int, HashSet<int>>();
        public double[] Axes = new double[8]; public int HatValue = -1;
        public string LastLine = "";
        public volatile bool Alive = true;
    }

    static readonly object OutLock = new object();
    static readonly Dictionary<string, Device> Devices = new Dictionary<string, Device>();
    static int NextId;

    static void Emit(string line) { lock (OutLock) { Console.Out.WriteLine(line); Console.Out.Flush(); } }
    static string Json(string text)
    {
        var sb = new StringBuilder("\"");
        foreach (char c in text ?? "")
        {
            if (c == '"' || c == '\\') sb.Append('\\').Append(c);
            else if (c < 32 || c > 126) sb.Append("\\u").Append(((int)c).ToString("x4"));
            else sb.Append(c);
        }
        return sb.Append('"').ToString();
    }

    public static void Run()
    {
        Console.OutputEncoding = new UTF8Encoding(false);
        var stdin = new Thread(delegate () { try { while (Console.In.ReadLine() != null) { } } catch { } Environment.Exit(0); });
        stdin.IsBackground = true; stdin.Start();
        while (true)
        {
            try { Scan(); } catch (Exception error) { Emit("{\"t\":\"error\",\"message\":" + Json(error.Message) + "}"); }
            Thread.Sleep(2000);
        }
    }

    static List<string> InterfacePaths()
    {
        var paths = new List<string>();
        Guid guid; HidD_GetHidGuid(out guid);
        IntPtr set = SetupDiGetClassDevs(ref guid, IntPtr.Zero, IntPtr.Zero, 0x12);
        if (set == new IntPtr(-1)) return paths;
        try
        {
            for (int i = 0; ; i++)
            {
                var data = new SP_DEVICE_INTERFACE_DATA(); data.cbSize = Marshal.SizeOf(data);
                if (!SetupDiEnumDeviceInterfaces(set, IntPtr.Zero, ref guid, i, ref data)) break;
                int size; SetupDiGetDeviceInterfaceDetail(set, ref data, IntPtr.Zero, 0, out size, IntPtr.Zero);
                IntPtr detail = Marshal.AllocHGlobal(size);
                try
                {
                    Marshal.WriteInt32(detail, IntPtr.Size == 8 ? 8 : 6);
                    if (SetupDiGetDeviceInterfaceDetail(set, ref data, detail, size, out size, IntPtr.Zero))
                        paths.Add(Marshal.PtrToStringUni(new IntPtr(detail.ToInt64() + 4)));
                }
                finally { Marshal.FreeHGlobal(detail); }
            }
        }
        finally { SetupDiDestroyDeviceInfoList(set); }
        return paths;
    }

    static void Scan()
    {
        var present = new HashSet<string>(InterfacePaths(), StringComparer.OrdinalIgnoreCase);
        bool changed = false;
        lock (Devices)
        {
            foreach (var path in new List<string>(Devices.Keys))
                if (!present.Contains(path) || !Devices[path].Alive) { Close(Devices[path]); Devices.Remove(path); changed = true; }
            var opened = new List<Device>();
            foreach (var path in present)
            {
                if (Devices.ContainsKey(path) || Skipped.Contains(path)) continue;
                var device = Open(path);
                if (device == null) { Skipped.Add(path); continue; }
                Devices[path] = device; opened.Add(device); changed = true;
            }
            Skipped.IntersectWith(present);
            // Announce devices before their first state so every state line refers to a known device.
            if (changed) EmitDevices();
            foreach (var device in opened)
            {
                var reader = device;
                var thread = new Thread(delegate () { ReadLoop(reader); });
                thread.IsBackground = true; thread.Start();
            }
        }
    }
    static readonly HashSet<string> Skipped = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

    static Device Open(string path)
    {
        // Attribute/capability queries need no access rights, so non-controller HID devices are never opened for reading.
        using (var probe = CreateFile(path, 0, SHARE_RW, IntPtr.Zero, OPEN_EXISTING, 0, IntPtr.Zero))
        {
            if (probe.IsInvalid) return null;
            IntPtr data;
            if (!HidD_GetPreparsedData(probe, out data)) return null;
            var caps = new HIDP_CAPS();
            if (HidP_GetCaps(data, ref caps) != HIDP_STATUS_SUCCESS || caps.UsagePage != 1 || (caps.Usage != 4 && caps.Usage != 5 && caps.Usage != 8))
            { HidD_FreePreparsedData(data); return null; }
            var attributes = new HIDD_ATTRIBUTES(); attributes.Size = Marshal.SizeOf(attributes);
            HidD_GetAttributes(probe, ref attributes);
            var nameBuffer = new byte[512];
            string name = HidD_GetProductString(probe, nameBuffer, nameBuffer.Length) ? Encoding.Unicode.GetString(nameBuffer).TrimEnd('\0').Split('\0')[0].Trim() : "";
            var handle = CreateFile(path, GENERIC_READ, SHARE_RW, IntPtr.Zero, OPEN_EXISTING, 0, IntPtr.Zero);
            if (handle.IsInvalid) { HidD_FreePreparsedData(data); return null; }
            var device = new Device { Id = NextId++, Path = path, Name = name, Vid = attributes.VendorID, Pid = attributes.ProductID, Usage = caps.Usage, Data = data, Handle = handle, ReportLength = caps.InputReportByteLength };
            Describe(device, caps);
            return device;
        }
    }

    static void Describe(Device device, HIDP_CAPS caps)
    {
        ushort count = caps.NumberInputButtonCaps;
        if (count > 0)
        {
            var buffer = new byte[72 * count];
            if (HidP_GetButtonCaps(0, buffer, ref count, device.Data) == HIDP_STATUS_SUCCESS)
                for (int i = 0; i < count; i++)
                {
                    int o = i * 72;
                    if (BitConverter.ToUInt16(buffer, o) != 9) continue;
                    ushort link = BitConverter.ToUInt16(buffer, o + 6);
                    if (!device.ButtonLinks.Contains(link)) device.ButtonLinks.Add(link);
                    int max = buffer[o + 12] != 0 ? BitConverter.ToUInt16(buffer, o + 58) : BitConverter.ToUInt16(buffer, o + 56);
                    device.ButtonCount = Math.Max(device.ButtonCount, max);
                }
        }
        device.MaxUsages = Math.Max(1, HidP_MaxUsageListLength(0, 9, device.Data));
        count = caps.NumberInputValueCaps;
        if (count == 0) return;
        var values = new byte[72 * count];
        if (HidP_GetValueCaps(0, values, ref count, device.Data) != HIDP_STATUS_SUCCESS) return;
        int sliders = 0;
        for (int i = 0; i < count; i++)
        {
            int o = i * 72;
            ushort page = BitConverter.ToUInt16(values, o);
            if (page != 1) continue;
            bool range = values[o + 12] != 0;
            int first = BitConverter.ToUInt16(values, o + 56), last = range ? BitConverter.ToUInt16(values, o + 58) : first;
            for (int usage = first; usage <= last; usage++)
            {
                var input = new ValueInput
                {
                    Page = page, Link = BitConverter.ToUInt16(values, o + 6), Usage = (ushort)usage,
                    Bits = BitConverter.ToUInt16(values, o + 18), Min = BitConverter.ToInt32(values, o + 40), Max = BitConverter.ToInt32(values, o + 44)
                };
                // DirectInput order: X, Y, Z, Rx, Ry, Rz, then sliders and dials share slider1/slider2.
                if (usage >= 0x30 && usage <= 0x35) input.Slot = usage - 0x30;
                else if ((usage == 0x36 || usage == 0x37) && sliders < 2) input.Slot = 6 + sliders++;
                else if (usage == 0x39 && device.Hat == null) { device.Hat = input; continue; }
                else continue;
                if (device.Values.Exists(item => item.Slot == input.Slot)) continue;
                device.Values.Add(input);
            }
        }
    }

    static void Close(Device device)
    {
        device.Alive = false;
        try { device.Handle.Dispose(); } catch { }
    }

    static void ReadLoop(Device device)
    {
        var report = new byte[Math.Max(1, device.ReportLength)];
        var usages = new ushort[device.MaxUsages];
        try
        {
            using (var stream = new FileStream(device.Handle, FileAccess.Read, report.Length, false))
            {
                while (device.Alive)
                {
                    int read = stream.Read(report, 0, report.Length);
                    if (read <= 0) break;
                    Parse(device, report, usages);
                }
            }
        }
        catch { }
        device.Alive = false;
    }

    static int Signed(int raw, ValueInput input)
    {
        if (input.Min < 0 && input.Bits > 0 && input.Bits < 32 && (raw & (1 << (input.Bits - 1))) != 0) return raw - (1 << input.Bits);
        return raw;
    }

    static void Parse(Device device, byte[] report, ushort[] usages)
    {
        bool sawButtons = false; var pressed = new HashSet<int>();
        foreach (var link in device.ButtonLinks)
        {
            int length = usages.Length;
            if (HidP_GetUsages(0, 9, link, usages, ref length, device.Data, report, report.Length) != HIDP_STATUS_SUCCESS) continue;
            sawButtons = true;
            for (int i = 0; i < length; i++) pressed.Add(usages[i]);
        }
        if (sawButtons) device.ButtonsByReport[report[0]] = pressed;
        foreach (var input in device.Values)
        {
            int raw;
            if (HidP_GetUsageValue(0, input.Page, input.Link, input.Usage, out raw, device.Data, report, report.Length) != HIDP_STATUS_SUCCESS) continue;
            double span = (double)input.Max - input.Min;
            if (span <= 0) continue;
            double value = ((Signed(raw, input) - (double)input.Min) / span) * 2 - 1;
            device.Axes[input.Slot] = Math.Max(-1, Math.Min(1, Math.Round(value, 3)));
        }
        if (device.Hat != null)
        {
            int raw;
            if (HidP_GetUsageValue(0, device.Hat.Page, device.Hat.Link, device.Hat.Usage, out raw, device.Data, report, report.Length) == HIDP_STATUS_SUCCESS)
            {
                int positions = device.Hat.Max - device.Hat.Min + 1;
                device.HatValue = raw < device.Hat.Min || raw > device.Hat.Max || positions < 4 ? -1 : (int)((raw - device.Hat.Min) * 8L / positions);
            }
        }
        var all = new SortedSet<int>();
        foreach (var set in device.ButtonsByReport.Values) all.UnionWith(set);
        var sb = new StringBuilder("{\"t\":\"s\",\"i\":").Append(device.Id).Append(",\"b\":[").Append(string.Join(",", all)).Append("],\"a\":[");
        for (int i = 0; i < 8; i++) sb.Append(i == 0 ? "" : ",").Append(device.Axes[i].ToString("0.###", System.Globalization.CultureInfo.InvariantCulture));
        sb.Append("],\"h\":").Append(device.HatValue).Append('}');
        string line = sb.ToString();
        if (line == device.LastLine) return;
        device.LastLine = line;
        Emit(line);
    }

    static void EmitDevices()
    {
        var list = new List<Device>(Devices.Values);
        list.Sort(delegate (Device a, Device b) { return string.Compare(a.Path, b.Path, StringComparison.OrdinalIgnoreCase); });
        var sb = new StringBuilder("{\"t\":\"devices\",\"list\":[");
        for (int i = 0; i < list.Count; i++)
        {
            var d = list[i];
            var axes = new List<string>();
            foreach (var value in d.Values) axes.Add(value.Slot.ToString());
            sb.Append(i == 0 ? "" : ",").Append("{\"i\":").Append(d.Id)
              .Append(",\"name\":").Append(Json(d.Name))
              .Append(",\"vid\":\"").Append(d.Vid.ToString("x4")).Append("\",\"pid\":\"").Append(d.Pid.ToString("x4"))
              .Append("\",\"usage\":").Append(d.Usage)
              .Append(",\"buttons\":").Append(d.ButtonCount)
              .Append(",\"axes\":[").Append(string.Join(",", axes)).Append("]")
              .Append(",\"hat\":").Append(d.Hat != null ? "true" : "false")
              .Append(",\"path\":").Append(Json(d.Path)).Append('}');
        }
        Emit(sb.Append("]}").ToString());
    }
}
