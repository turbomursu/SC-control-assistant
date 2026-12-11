// Installer and uninstaller of SC Hauling Planner, for the current user only (no administrator rights needed).
// Built by tools/release/build-hauling.mjs with the C# compiler that comes with Windows; the program files are an
// embedded zip ("payload.zip", one top folder "SC Hauling Planner/").
//
//   Setup.exe                     install (asks first)
//   Setup.exe /silent [/dir=<folder>] [/shortcuts=<folder>|none] [/desktop] [/noregister] [/run]
//   Uninstall.exe /uninstall      (copied into the install folder; Windows' Apps list runs it)
//   Uninstall.exe /uninstall /silent [/removedata]
//
// Installs to %LOCALAPPDATA%\Programs\SC Hauling Planner; a Start menu shortcut; optionally a desktop shortcut; an entry
// in Windows' Apps list (HKCU). The user's data (%LOCALAPPDATA%\SC Hauling Planner) is kept unless they choose otherwise.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

static class Setup
{
    const string Name = "SC Hauling Planner";
    const string RegKey = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\SCHaulingPlanner";
    static bool silent;

    static string LocalAppData { get { return Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData); } }
    static string DefaultDir { get { return Path.Combine(LocalAppData, @"Programs\" + Name); } }
    static string DataDir { get { return Path.Combine(LocalAppData, Name); } }
    static string StartMenu { get { return Environment.GetFolderPath(Environment.SpecialFolder.Programs); } }
    static string Desktop { get { return Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory); } }

    static string Opt(string[] args, string name)
    {
        foreach (string a in args)
            if (a.StartsWith("/" + name + "=", StringComparison.OrdinalIgnoreCase)) return a.Substring(name.Length + 2).Trim('"');
        return null;
    }
    static bool Has(string[] args, string name)
    {
        foreach (string a in args) if (string.Equals(a, "/" + name, StringComparison.OrdinalIgnoreCase)) return true;
        return false;
    }
    static void Say(string text, MessageBoxIcon icon)
    {
        if (silent) Console.Error.WriteLine(text);
        else MessageBox.Show(text, Name + " " + Version.Text, MessageBoxButtons.OK, icon);
    }

    [STAThread]
    static int Main(string[] args)
    {
        silent = Has(args, "silent");
        Application.EnableVisualStyles();
        try
        {
            if (Has(args, "uninstall-from-temp")) return UninstallFiles(Opt(args, "dir"), Has(args, "removedata"));
            if (Has(args, "uninstall")) return Uninstall(args);
            return Install(args);
        }
        catch (Exception e) { Say("Something went wrong: " + e.Message, MessageBoxIcon.Error); return 1; }
    }

    // ---- install ----
    static int Install(string[] args)
    {
        string dir = Opt(args, "dir") ?? DefaultDir;
        string shortcuts = Opt(args, "shortcuts") ?? StartMenu;
        bool desktop = Has(args, "desktop"), run = Has(args, "run"), register = !Has(args, "noregister");
        if (!silent)
        {
            var form = new InstallForm(dir);
            if (form.ShowDialog() != DialogResult.OK) return 2;
            desktop = form.Desktop.Checked; run = form.Run.Checked;
        }
        StopPlanner(dir);
        string payload = Path.Combine(Path.GetTempPath(), "sc-hauling-payload-" + Guid.NewGuid().ToString("N") + ".zip");
        using (Stream s = Assembly.GetExecutingAssembly().GetManifestResourceStream("payload.zip"))
        using (FileStream f = File.Create(payload)) s.CopyTo(f);
        try
        {
            // Replace the program files; anything else in the folder (and the user's data elsewhere) stays.
            foreach (string sub in new[] { "app", "runtime" })
                if (Directory.Exists(Path.Combine(dir, sub))) DeleteDir(Path.Combine(dir, sub));
            Directory.CreateDirectory(dir);
            using (ZipArchive zip = ZipFile.OpenRead(payload))
                foreach (ZipArchiveEntry e in zip.Entries)
                {
                    string rel = e.FullName.Replace('/', '\\');
                    int cut = rel.IndexOf('\\');
                    if (cut < 0) continue; // the top folder itself
                    rel = rel.Substring(cut + 1);
                    if (rel.Length == 0) continue;
                    string target = Path.GetFullPath(Path.Combine(dir, rel));
                    if (!target.StartsWith(Path.GetFullPath(dir), StringComparison.OrdinalIgnoreCase)) throw new IOException("Bad path in the package: " + e.FullName);
                    if (rel.EndsWith("\\")) { Directory.CreateDirectory(target); continue; }
                    Directory.CreateDirectory(Path.GetDirectoryName(target));
                    e.ExtractToFile(target, true);
                }
        }
        finally { try { File.Delete(payload); } catch (IOException) { } }
        string uninstaller = Path.Combine(dir, "Uninstall.exe");
        File.Copy(Assembly.GetExecutingAssembly().Location, uninstaller, true);
        string exe = Path.Combine(dir, "Hauling Planner.exe");
        if (!string.Equals(shortcuts, "none", StringComparison.OrdinalIgnoreCase))
        {
            Directory.CreateDirectory(shortcuts);
            Shortcut(Path.Combine(shortcuts, Name + ".lnk"), exe, dir);
        }
        if (desktop) Shortcut(Path.Combine(Desktop, Name + ".lnk"), exe, dir);
        if (register)
            using (RegistryKey k = Registry.CurrentUser.CreateSubKey(RegKey))
            {
                k.SetValue("DisplayName", Name);
                k.SetValue("DisplayVersion", Version.Text);
                k.SetValue("Publisher", "SC Control Assistant");
                k.SetValue("InstallLocation", dir);
                k.SetValue("DisplayIcon", exe);
                k.SetValue("UninstallString", "\"" + uninstaller + "\" /uninstall");
                k.SetValue("QuietUninstallString", "\"" + uninstaller + "\" /uninstall /silent");
                k.SetValue("NoModify", 1, RegistryValueKind.DWord);
                k.SetValue("NoRepair", 1, RegistryValueKind.DWord);
                k.SetValue("EstimatedSize", (int)(DirSize(dir) / 1024), RegistryValueKind.DWord);
                k.SetValue("ShortcutsFolder", shortcuts);
            }
        if (run) Process.Start(new ProcessStartInfo(exe) { WorkingDirectory = dir });
        else if (!silent) Say(Name + " is installed. Open it from the Start menu.", MessageBoxIcon.Information);
        return 0;
    }

    sealed class InstallForm : Form
    {
        public readonly CheckBox Desktop = new CheckBox(), Run = new CheckBox();
        public InstallForm(string dir)
        {
            Text = "Install " + Name + " " + Version.Text;
            FormBorderStyle = FormBorderStyle.FixedDialog; MaximizeBox = false; MinimizeBox = false; StartPosition = FormStartPosition.CenterScreen;
            Font = new Font("Segoe UI", 9); ClientSize = new Size(500, 230);
            try { Icon = Icon.ExtractAssociatedIcon(Assembly.GetExecutingAssembly().Location); } catch (ArgumentException) { }
            var info = new Label();
            info.Text = "Plans your Star Citizen hauling contracts: the order of stops and how to load your ship. It reads the game's Game.log and never changes game files.\n\n"
                + "Installs for you only, into:\n" + dir + "\n\nYour contract fixes and ship settings are kept in " + DataDir + ".";
            info.SetBounds(16, 12, 470, 118);
            Desktop.Text = "Add a desktop shortcut"; Desktop.SetBounds(16, 136, 300, 24); Desktop.Checked = true;
            Run.Text = "Open " + Name + " when done"; Run.SetBounds(16, 162, 300, 24); Run.Checked = true;
            var ok = new Button(); ok.Text = "Install"; ok.DialogResult = DialogResult.OK; ok.SetBounds(312, 192, 84, 28);
            var cancel = new Button(); cancel.Text = "Cancel"; cancel.DialogResult = DialogResult.Cancel; cancel.SetBounds(404, 192, 84, 28);
            Controls.AddRange(new Control[] { info, Desktop, Run, ok, cancel });
            AcceptButton = ok; CancelButton = cancel;
        }
    }

    // ---- uninstall ----
    static int Uninstall(string[] args)
    {
        string dir = Path.GetDirectoryName(Assembly.GetExecutingAssembly().Location);
        bool removeData = Has(args, "removedata");
        if (!silent)
        {
            if (MessageBox.Show("Remove " + Name + " from this computer?", Name, MessageBoxButtons.OKCancel, MessageBoxIcon.Question) != DialogResult.OK) return 2;
            if (Directory.Exists(DataDir))
                removeData = MessageBox.Show("Also delete your saved contract fixes and ship settings?\n\n" + DataDir + "\n\nChoose No to keep them for a later install.",
                    Name, MessageBoxButtons.YesNo, MessageBoxIcon.Question, MessageBoxDefaultButton.Button2) == DialogResult.Yes;
        }
        StopPlanner(dir);
        string shortcuts = StartMenu;
        using (RegistryKey k = Registry.CurrentUser.OpenSubKey(RegKey))
            if (k != null && k.GetValue("ShortcutsFolder") is string) shortcuts = (string)k.GetValue("ShortcutsFolder");
        foreach (string lnk in new[] { Path.Combine(shortcuts, Name + ".lnk"), Path.Combine(Desktop, Name + ".lnk") })
            try { if (File.Exists(lnk)) File.Delete(lnk); } catch (IOException) { }
        Registry.CurrentUser.DeleteSubKeyTree(RegKey, false);
        // This program runs from the folder it removes: a copy in the temp folder finishes the job.
        string copy = Path.Combine(Path.GetTempPath(), "sc-hauling-uninstall-" + Guid.NewGuid().ToString("N").Substring(0, 8) + ".exe");
        File.Copy(Assembly.GetExecutingAssembly().Location, copy, true);
        var psi = new ProcessStartInfo(copy, "/uninstall-from-temp /dir=\"" + dir + "\"" + (removeData ? " /removedata" : "") + (silent ? " /silent" : ""));
        psi.UseShellExecute = false;
        Process.Start(psi);
        return 0;
    }

    static int UninstallFiles(string dir, bool removeData)
    {
        if (string.IsNullOrEmpty(dir) || !File.Exists(Path.Combine(dir, "Hauling Planner.exe"))) { Say("Nothing to remove in " + dir + ".", MessageBoxIcon.Warning); return 1; }
        for (int i = 0; i < 40; i++) // the uninstaller that started this needs a moment to end
        {
            try { DeleteDir(dir); break; }
            catch (IOException) { Thread.Sleep(250); }
            catch (UnauthorizedAccessException) { Thread.Sleep(250); }
        }
        if (removeData && Directory.Exists(DataDir)) try { DeleteDir(DataDir); } catch (IOException) { } catch (UnauthorizedAccessException) { }
        if (!silent) Say(Name + " has been removed." + (Directory.Exists(dir) ? "\n\nSome files could not be deleted: " + dir : ""), MessageBoxIcon.Information);
        // This copy deletes itself once it has ended.
        Process.Start(new ProcessStartInfo("cmd.exe", "/d /c ping -n 3 127.0.0.1 >nul & del /q \"" + Assembly.GetExecutingAssembly().Location + "\"") { CreateNoWindow = true, UseShellExecute = false });
        return 0;
    }

    // ---- helpers ----
    // Ends a planner running from this folder (its bundled Node.js), so its files can be replaced or removed.
    static void StopPlanner(string dir)
    {
        string node = Path.GetFullPath(Path.Combine(dir, @"runtime\node.exe"));
        foreach (Process p in Process.GetProcessesByName("node"))
        {
            try
            {
                if (string.Equals(Path.GetFullPath(p.MainModule.FileName), node, StringComparison.OrdinalIgnoreCase)) { p.Kill(); p.WaitForExit(5000); }
            }
            catch (Exception) { } // another user's or a protected process: not ours
        }
    }

    static void DeleteDir(string dir)
    {
        foreach (string f in Directory.GetFiles(dir, "*", SearchOption.AllDirectories)) File.SetAttributes(f, FileAttributes.Normal);
        Directory.Delete(dir, true);
    }

    static long DirSize(string dir)
    {
        long n = 0;
        foreach (string f in Directory.GetFiles(dir, "*", SearchOption.AllDirectories)) n += new FileInfo(f).Length;
        return n;
    }

    static void Shortcut(string lnk, string target, string workDir)
    {
        Type t = Type.GetTypeFromProgID("WScript.Shell");
        object shell = Activator.CreateInstance(t);
        object s = t.InvokeMember("CreateShortcut", BindingFlags.InvokeMethod, null, shell, new object[] { lnk });
        Type st = s.GetType();
        st.InvokeMember("TargetPath", BindingFlags.SetProperty, null, s, new object[] { target });
        st.InvokeMember("WorkingDirectory", BindingFlags.SetProperty, null, s, new object[] { workDir });
        st.InvokeMember("IconLocation", BindingFlags.SetProperty, null, s, new object[] { target + ",0" });
        st.InvokeMember("Description", BindingFlags.SetProperty, null, s, new object[] { "Plans Star Citizen hauling contracts" });
        st.InvokeMember("Save", BindingFlags.InvokeMethod, null, s, null);
    }
}
