using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Threading;
using Microsoft.Win32.SafeHandles;

namespace ScShipVoice
{
    /// <summary>Reads the buttons of game controllers. Read-only and shared, so the game and other programs keep using them.</summary>
    internal static class HidButtons
    {
        internal sealed class Device { public string Path; public string Id; public string Name; }

        [StructLayout(LayoutKind.Sequential)] private struct InterfaceData { public int Size; public Guid Class; public int Flags; public IntPtr Reserved; }
        [StructLayout(LayoutKind.Sequential)]
        private struct Caps
        {
            public ushort Usage, UsagePage, InputLength, OutputLength, FeatureLength;
            [MarshalAs(UnmanagedType.ByValArray, SizeConst = 17)] public ushort[] Reserved;
            public ushort Nodes, InputButtonCaps, InputValueCaps, InputData, OutputButtonCaps, OutputValueCaps, OutputData, FeatureButtonCaps, FeatureValueCaps, FeatureData;
        }
        [DllImport("hid.dll")] private static extern void HidD_GetHidGuid(out Guid guid);
        [DllImport("hid.dll")] private static extern bool HidD_GetPreparsedData(SafeFileHandle device, out IntPtr data);
        [DllImport("hid.dll")] private static extern bool HidD_FreePreparsedData(IntPtr data);
        [DllImport("hid.dll", CharSet = CharSet.Unicode)] private static extern bool HidD_GetProductString(SafeFileHandle device, byte[] text, int length);
        [DllImport("hid.dll")] private static extern int HidP_GetCaps(IntPtr data, out Caps caps);
        [DllImport("hid.dll")] private static extern int HidP_GetUsages(int type, ushort page, ushort collection, [Out] ushort[] usages, ref int count, IntPtr data, byte[] report, int length);
        [DllImport("setupapi.dll", CharSet = CharSet.Unicode)] private static extern IntPtr SetupDiGetClassDevs(ref Guid guid, IntPtr enumerator, IntPtr parent, int flags);
        [DllImport("setupapi.dll")] private static extern bool SetupDiEnumDeviceInterfaces(IntPtr set, IntPtr info, ref Guid guid, int index, ref InterfaceData data);
        [DllImport("setupapi.dll", CharSet = CharSet.Unicode)] private static extern bool SetupDiGetDeviceInterfaceDetail(IntPtr set, ref InterfaceData data, IntPtr detail, int size, out int needed, IntPtr info);
        [DllImport("setupapi.dll")] private static extern bool SetupDiDestroyDeviceInfoList(IntPtr set);
        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] private static extern SafeFileHandle CreateFile(string path, uint access, int share, IntPtr security, int creation, int flags, IntPtr template);
        [DllImport("kernel32.dll", SetLastError = true)] private static extern bool ReadFile(SafeFileHandle file, byte[] buffer, int length, out int read, IntPtr overlapped);

        private const uint Read = 0x80000000;
        private static SafeFileHandle Open(string path, uint access) => CreateFile(path, access, 3, IntPtr.Zero, 3, 0, IntPtr.Zero);

        /// <summary>Joysticks and gamepads that are plugged in. Id is like "VID_4098&amp;PID_BEE2".</summary>
        internal static List<Device> List()
        {
            var found = new List<Device>();
            HidD_GetHidGuid(out var guid);
            var set = SetupDiGetClassDevs(ref guid, IntPtr.Zero, IntPtr.Zero, 0x12); // present, interfaces
            try
            {
                var data = new InterfaceData { Size = Marshal.SizeOf<InterfaceData>() };
                for (var i = 0; SetupDiEnumDeviceInterfaces(set, IntPtr.Zero, ref guid, i, ref data); i++)
                {
                    SetupDiGetDeviceInterfaceDetail(set, ref data, IntPtr.Zero, 0, out var needed, IntPtr.Zero);
                    var detail = Marshal.AllocHGlobal(needed);
                    string path;
                    try
                    {
                        Marshal.WriteInt32(detail, IntPtr.Size == 8 ? 8 : 6);
                        if (!SetupDiGetDeviceInterfaceDetail(set, ref data, detail, needed, out _, IntPtr.Zero)) continue;
                        path = Marshal.PtrToStringUni(detail + 4);
                    }
                    finally { Marshal.FreeHGlobal(detail); }
                    using var file = Open(path, 0);
                    if (file.IsInvalid || !HidD_GetPreparsedData(file, out var parsed)) continue;
                    HidP_GetCaps(parsed, out var caps);
                    HidD_FreePreparsedData(parsed);
                    if (caps.UsagePage != 1 || (caps.Usage != 4 && caps.Usage != 5) || caps.InputButtonCaps == 0) continue;
                    var text = new byte[256];
                    var name = HidD_GetProductString(file, text, text.Length) ? System.Text.Encoding.Unicode.GetString(text).Split('\0')[0] : "";
                    var at = path.IndexOf("vid_", StringComparison.OrdinalIgnoreCase);
                    found.Add(new Device { Path = path, Name = name, Id = at >= 0 && path.Length >= at + 17 ? path.Substring(at, 17).ToUpperInvariant() : path });
                }
            }
            finally { SetupDiDestroyDeviceInfoList(set); }
            return found;
        }

        /// <summary>Calls back with the pressed buttons on every report, until the device is unplugged.</summary>
        internal static void Follow(string path, Action<HashSet<int>> report)
        {
            using var file = Open(path, Read);
            if (file.IsInvalid || !HidD_GetPreparsedData(file, out var parsed)) throw new InvalidOperationException("cannot open the controller");
            try
            {
                HidP_GetCaps(parsed, out var caps);
                var buffer = new byte[caps.InputLength];
                var usages = new ushort[512];
                while (ReadFile(file, buffer, buffer.Length, out var read, IntPtr.Zero))
                {
                    var count = usages.Length;
                    if (read == 0 || HidP_GetUsages(0, 9, 0, usages, ref count, parsed, buffer, buffer.Length) != 0x00110000) continue; // another kind of report
                    var pressed = new HashSet<int>();
                    for (var i = 0; i < count; i++) pressed.Add(usages[i]);
                    report(pressed);
                }
            }
            finally { HidD_FreePreparsedData(parsed); }
        }
    }
}
