// "Hauling Planner.exe" of the installed SC Hauling Planner: starts the bundled Node.js on the planner without a console
// window, with the user's data in %LOCALAPPDATA%\SC Hauling Planner (SC_HAULING_HOME overrides it, for tests).
// Built by tools/release/build-hauling.mjs with the C# compiler that comes with Windows (.NET Framework 4, C# 5).
using System;
using System.Diagnostics;
using System.IO;
using System.Windows.Forms;

static class Launcher
{
    static string Q(string s) { return "\"" + s + "\""; }

    [STAThread]
    static int Main()
    {
        string dir = AppDomain.CurrentDomain.BaseDirectory;
        string node = Path.Combine(dir, @"runtime\node.exe");
        string app = Path.Combine(dir, @"app\tools\hauling\app.mjs");
        string home = Environment.GetEnvironmentVariable("SC_HAULING_HOME");
        if (string.IsNullOrEmpty(home))
            home = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "SC Hauling Planner");
        if (!File.Exists(node) || !File.Exists(app))
        {
            MessageBox.Show("The planner's files are missing from " + dir + ". Reinstall SC Hauling Planner.", "SC Hauling Planner", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
        Directory.CreateDirectory(home);
        // Node's error output while starting goes to a temp file of its own (a running planner keeps its file open);
        // files of earlier starts are removed once their planner has ended.
        string temp = Path.GetTempPath();
        foreach (string old in Directory.GetFiles(temp, "sc-hauling-start-*.log"))
            try { File.Delete(old); } catch (IOException) { } catch (UnauthorizedAccessException) { }
        string errors = Path.Combine(temp, "sc-hauling-start-" + Guid.NewGuid().ToString("N").Substring(0, 8) + ".log");
        // cmd only to catch Node's own error output (a start that fails before the planner can log anything).
        var psi = new ProcessStartInfo(Environment.GetEnvironmentVariable("ComSpec") ?? "cmd.exe",
            "/d /s /c \"" + Q(node) + " " + Q(app) + " --home " + Q(home) + " 2>" + Q(errors) + "\"");
        psi.UseShellExecute = false;
        psi.CreateNoWindow = true;
        psi.WorkingDirectory = dir;
        Process p;
        try { p = Process.Start(psi); }
        catch (Exception e)
        {
            MessageBox.Show("Could not start the planner: " + e.Message, "SC Hauling Planner", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
        // A planner that is already running opens another window and ends at once (exit code 0).
        if (p.WaitForExit(8000) && p.ExitCode != 0)
        {
            string text = "";
            try { text = File.ReadAllText(errors).Trim(); } catch (IOException) { }
            if (text.Length > 1500) text = text.Substring(text.Length - 1500);
            MessageBox.Show("The planner stopped while starting." + (text.Length > 0 ? "\n\n" + text : "") + "\n\nLog: " + Path.Combine(home, @"hauling\desktop\app.log"),
                "SC Hauling Planner", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
        return 0;
    }
}
