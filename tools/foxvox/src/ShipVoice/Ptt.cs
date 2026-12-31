using System;
using System.Collections.Generic;
using System.IO;
using System.Text.RegularExpressions;
using System.Threading;

namespace ScShipVoice
{
    /// <summary>Push-to-talk: voice commands count only when the button in ptt.txt was held while you spoke. Without that file they always count.</summary>
    internal static class Ptt
    {
        private const int After = 2000; // FoxVox reports a phrase a moment after it ends, often once the button is up again
        private static readonly object Gate = new object();
        private static int _started;
        private static string _device;
        private static int _button;
        private static bool _down;
        private static long _released = long.MinValue / 2;

        internal static void Start()
        {
            if (Interlocked.CompareExchange(ref _started, 1, 0) != 0) return;
            var file = Path.Combine(Log.Folder, "ptt.txt");
            if (File.Exists(file)) Use(File.ReadAllLines(file));
            if (_device == null) { Log.Write("Push-to-talk is not set, voice commands always count"); return; }
            new Thread(Watch) { IsBackground = true, Name = "Push-to-talk" }.Start();
        }

        // A line like "VID_4098&PID_BD64 button 16".
        internal static bool Use(string[] lines)
        {
            _device = null;
            foreach (var line in lines)
            {
                var m = Regex.Match(line, @"^\s*(VID_[0-9A-F]{4}&PID_[0-9A-F]{4})\s+button\s+(\d+)\s*$", RegexOptions.IgnoreCase);
                if (m.Success) { _device = m.Groups[1].Value.ToUpperInvariant(); _button = int.Parse(m.Groups[2].Value); }
            }
            return _device != null;
        }

        private static void Watch()
        {
            string last = null;
            void Say(string text) { if (text != last) Log.Write(last = text); }
            while (true)
            {
                try
                {
                    var device = HidButtons.List().Find(d => d.Id == _device);
                    if (device == null) Say("Push-to-talk: the controller is not plugged in");
                    else
                    {
                        Say($"Push-to-talk: button {_button} on {device.Name}");
                        HidButtons.Follow(device.Path, pressed => Update(pressed, Environment.TickCount64));
                        Say("Push-to-talk: the controller was unplugged");
                    }
                }
                catch (Exception e) { Say("Push-to-talk: " + e.Message); }
                Update(new HashSet<int>(), Environment.TickCount64);
                Thread.Sleep(2000);
            }
        }

        internal static void Update(HashSet<int> pressed, long time)
        {
            var down = pressed.Contains(_button);
            lock (Gate)
            {
                if (_down && !down) _released = time;
                _down = down;
            }
        }

        internal static bool Held(long time)
        {
            lock (Gate) return _device == null || _down || time - _released <= After;
        }
    }
}
