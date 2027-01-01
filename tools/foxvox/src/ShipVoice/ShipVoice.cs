using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Globalization;
using System.Net.Http;
using System.Reflection;
using System.Threading;
using System.Threading.Tasks;

namespace ScShipVoice
{
    /// <summary>FoxVox voice plugin: spoken answers about your Star Citizen ship. Read-only; talks to this PC only.</summary>
    public static class ShipVoice
    {
        private const string Address = "http://127.0.0.1:4190/values";
        private const string Chime = @"C:\Windows\Media\Alarm09.wav";
        [System.Runtime.InteropServices.DllImport("winmm.dll", CharSet = System.Runtime.InteropServices.CharSet.Unicode)]
        private static extern bool PlaySound(string file, IntPtr module, int flags);
        private const double MinConfidence = 0.5; // below this it is usually noise or half a phrase
        private const string Ask = "status,report,check,level";
        private static readonly HttpClient Http = new HttpClient(new SocketsHttpHandler { UseProxy = false, AllowAutoRedirect = false }) { Timeout = TimeSpan.FromSeconds(2) };

        // Command name, its group's trigger words, then the words that follow. Every group has its own trigger word:
        // FoxVox treats groups without one as "default" groups, which only get what nothing else matched.
        private static readonly string[,] Commands =
        {
            { "Fuel status", "fuel", Ask },
            { "Shield status", "shield,shields", Ask },
            { "Hull status", "hull,damage", Ask },
            { "Ship status", "ship", Ask },
            { "Weapon status", "weapon,weapons", Ask },
            { "Countermeasure status", "countermeasure,countermeasures,decoy,decoys", Ask },
            { "Quantum status", "quantum", Ask },
            { "Gear status", "gear,landing gear", Ask },
            { "Mode status", "mode,flight mode", Ask },
            { "Health status", "health,medical", Ask },
            { "Elevator status", "elevator", Ask },
            { "Where am I", "where,location", "am I," + Ask },
            { "Stop talking", "stop", "talking" },
            { "Sound check", "sound", "check,test" },
            { "Alerts on", "alert,alerts,warnings", "on,enable" },
            { "Alerts off", "alert,alerts,warnings", "off,disable" },
        };

        /// <summary>Voice commands without a wake word: "fuel status".</summary>
        public static Dictionary<string, string> GetVoiceCommands() => Build("");

        /// <summary>The same commands after a wake word: "computer fuel status".</summary>
        public static Dictionary<string, string> GetVoiceCommandsComputer() => Build("computer");

        private static Dictionary<string, string> Build(string wake)
        {
            var keys = new Dictionary<string, string>();
            for (var i = 0; i < Commands.GetLength(0); i++)
            {
                var first = 0; // commands with the same trigger words share a group
                while (Commands[first, 1] != Commands[i, 1]) first++;
                var group = "Ship: " + Commands[first, 0];
                keys[group] = wake == "" ? Commands[i, 1] : wake + " " + Commands[i, 1].Replace(",", "," + wake + " ");
                keys[group + "|" + Commands[i, 0]] = Commands[i, 2];
            }
            Alerts.Start();
            Ptt.Start();
            Log.Write("FoxVox asked for the voice commands: " + Commands.GetLength(0));
            return keys;
        }

        // True when the phrase has both a trigger word and a following word of the command.
        private static bool SaidInFull(string command, string phrase)
        {
            var heard = " " + phrase.Trim().ToLowerInvariant() + " ";
            bool Has(string words) => Array.Exists(words.Split(','), w => heard.Contains(" " + w.ToLowerInvariant() + " "));
            for (var i = 0; i < Commands.GetLength(0); i++) if (Commands[i, 0] == command) return Has(Commands[i, 1]) && Has(Commands[i, 2]);
            return false;
        }

        // The command name FoxVox reports, or failing that the one whose words are in the phrase.
        internal static string Find(Dictionary<string, string> results)
        {
            string Get(string name) => results.TryGetValue(name, out var v) && v != null ? v.Trim() : "";
            var said = Get("Sp_Command");
            said = said.Substring(said.LastIndexOf('|') + 1).Trim();
            for (var i = 0; i < Commands.GetLength(0); i++) if (Commands[i, 0].Equals(said, StringComparison.OrdinalIgnoreCase)) return Commands[i, 0];
            var phrase = " " + Get("Sp_Phrase").ToLowerInvariant() + " ";
            bool Has(string words) => Array.Exists(words.Split(','), w => phrase.Contains(" " + w.ToLowerInvariant() + " "));
            for (var i = 0; i < Commands.GetLength(0); i++) if (Has(Commands[i, 1]) && Has(Commands[i, 2])) return Commands[i, 0];
            return null;
        }

        /// <summary>FoxVox calls this when it recognises one of the commands. Returns at once; the answer is spoken in the background.</summary>
        public static void OnVoice(Dictionary<string, string> results)
        {
            if (results == null) return;
            var held = Ptt.Held(Environment.TickCount64);
            var command = Find(results);
            string Sp(string name) => results.TryGetValue(name, out var v) ? v : "(none)";
            var sure = !results.TryGetValue("Sp_Confidence", out var c) || !double.TryParse(c?.Replace(',', '.'), NumberStyles.Float, CultureInfo.InvariantCulture, out var level) || level >= MinConfidence;
            // FoxVox can match a command on half its words. A stray "off" must not silence the warnings.
            var whole = command != "Alerts off" || SaidInFull(command, Sp("Sp_Phrase"));
            Log.Write($"Heard \"{Sp("Sp_Phrase")}\", group {Sp("Sp_Group")}, command {Sp("Sp_Command")}, confidence {Sp("Sp_Confidence")} -> {(command == null ? "not ours" : !held ? "ignored, button not held" : !sure ? "ignored, not sure enough" : !whole ? "ignored, needs the full phrase" : command)}");
            if (command == null || !held || !sure || !whole) return;
            if (command == "Sound check")
            {
                if (!PlaySound(Chime, IntPtr.Zero, 0x20001)) Log.Write("Sound check: could not play " + Chime); // file, async
                return;
            }
            if (command.StartsWith("Alerts "))
            {
                Alerts.On = command == "Alerts on";
                Speech.Say(Alerts.On ? "Alerts on." : "Alerts off.");
                return;
            }
            _ = Task.Run(async () =>
            {
                var text = Answer(command, await Read().ConfigureAwait(false));
                if (text != null) Speech.Say(text);
            });
        }

        // The page server's values, or null when it isn't running.
        internal static async Task<Dictionary<string, string>> Read()
        {
            try
            {
                var values = new Dictionary<string, string>();
                foreach (var line in (await Http.GetStringAsync(Address).ConfigureAwait(false)).Split('\n'))
                {
                    var at = line.IndexOf('=');
                    if (at > 0) values[line.Substring(0, at)] = line.Substring(at + 1).Trim();
                }
                return values;
            }
            catch { return null; }
        }

        // The spoken text; "" stops talking, null = not one of our commands. values is null when the ship page's server isn't running.
        internal static string Answer(string command, Dictionary<string, string> values)
        {
            var known = false;
            for (var i = 0; i < Commands.GetLength(0); i++) known |= Commands[i, 0].Equals(command, StringComparison.OrdinalIgnoreCase);
            if (!known) return null;
            command = command.ToLowerInvariant();
            if (command == "stop talking") return "";
            if (values == null) return "M F D Charts is not running.";
            string T(string name) => values.TryGetValue("SC_" + name, out var v) && v != "None" ? v : null;
            int N(string name) => int.TryParse(T(name), out var n) ? n : -1;
            bool B(string name) => T(name) == "True";
            string P(string name) => N(name) < 0 ? "unknown" : N(name) + " percent";
            if (!B("Connected")) return "No data from the game.";
            if (!B("InGame")) return "You are not in the game yet.";

            if (command == "where am i") return T("Location") == null ? "Your location is unknown." : $"You are at {T("Location")}." + (B("Armistice") ? " This is an armistice zone." : "");
            if (command == "health status") return $"Health {P("Health")}. Oxygen {P("Oxygen")}. Hunger {P("Hunger")}. Thirst {P("Thirst")}.";
            if (command == "elevator status")
                return T("Elevator") switch { "Up" => "The freight elevator is up.", "Down" => "The freight elevator is down.", "Moving" => "The freight elevator is moving.", _ => "The freight elevator has not been used yet." };
            if (!B("InShip")) return "You are not in a ship.";

            var nav = T("Mode") == "NAV";
            var shields = nav && N("Shields") == 0 ? "Shields are down in nav mode." : $"Shields {P("Shields")}.";
            var mode = T("Mode") switch { "NAV" => "Nav mode.", "SCM" => "S C M mode.", null => "Flight mode unknown.", var other => other + " mode." };
            switch (command)
            {
                case "fuel status": return $"Hydrogen {P("HydrogenFuel")}. Quantum fuel {P("QuantumFuel")}.";
                case "shield status": return shields;
                case "hull status": return $"Hull {P("Hull")}.";
                case "ship status": return $"{(T("Ship") ?? "Ship").Replace("C.O. ", "")}. Hull {P("Hull")}. {shields} Hydrogen {P("HydrogenFuel")}. Quantum fuel {P("QuantumFuel")}. {mode}";
                case "weapon status": return B("WeaponsReady") ? "Weapons ready." : nav ? "Weapons are not ready in nav mode." : "Weapons are not ready.";
                case "countermeasure status": return N("Decoys") < 0 ? "Countermeasures unknown." : $"{N("Decoys")} decoys. {N("Noise")} noise.";
                case "gear status": return T("Gear") switch { "Deployed" => "Landing gear is down.", "Retracted" => "Landing gear is up.", "Deploying" => "Landing gear is going down.", "Retracting" => "Landing gear is going up.", _ => "Landing gear unknown." };
                case "mode status": return mode;
                default: // quantum status
                    var to = T("QuantumDestination");
                    var eta = N("QuantumEta");
                    var text = T("QuantumState") switch { "Off" => "Quantum drive is off.", "Traveling" => "In quantum travel.", "Aligning" => "Aligning for quantum travel.", "Cooldown" => "Quantum drive is cooling down.", "Idle" => $"Quantum drive idle. Spool {P("QuantumSpool")}.", _ => "Quantum drive unknown." };
                    if (to != null) text += $" Destination {to}.";
                    if (eta > 0) text += eta < 60 ? $" {eta} seconds left." : $" {eta / 60} minute{(eta < 120 ? "" : "s")} {eta % 60} seconds left.";
                    return text;
            }
        }
    }

    /// <summary>Spoken warnings when shields, hull or fuel drop past a level. Each level is said once, until the value has recovered.</summary>
    internal static class Alerts
    {
        private sealed class Watch
        {
            public string Value, Name;
            public int[] Levels;      // high to low
            public bool Armed = true; // shields and boost: only after they have been up, so charging isn't reported
            public int Said = 101;    // the lowest level already said
            public int Low;           // readings in a row below the next level
            public bool JustSaid;     // warned on this reading
        }

        private const int Recover = 10; // percent above a level before it can be said again
        internal static volatile bool On = true;
        internal static volatile string Last = "None";
        private static int _running;
        private static string _ship;
        private static readonly Dictionary<string, int[]> Levels = new Dictionary<string, int[]>();
        private static Watch[] _watches = Fresh();
        private static Watch[] _body = FreshBody();
        private static long _unsafeSince, _unsafeSaid, _asked;
        private static int _tries;
        private static bool _drained;      // shields have been low since they were last full
        private const int RepeatCollision = 3000;
        private static long _collisionSaid;
        internal static bool Urgent;       // the text from Check must not wait for what is being said
        private static int _sameShields;   // readings in a row that were low (while not drained) or full (while drained)

        private static Watch[] Fresh() => new[]
        {
            new Watch { Value = "SC_Shields", Name = "Shields", Levels = At("shields", 50, 25, 0), Armed = false },
            new Watch { Value = "SC_Hull", Name = "Hull", Levels = At("hull", 75, 50, 25) },
            new Watch { Value = "SC_HydrogenFuel", Name = "Hydrogen fuel", Levels = At("hydrogen", 25, 10) },
            new Watch { Value = "SC_QuantumFuel", Name = "Quantum fuel", Levels = At("quantum", 25, 10) },
            new Watch { Value = "SC_Boost", Name = "Boost", Levels = At("boost", 30), Armed = false },
        };

        private static Watch[] FreshBody() => new[]
        {
            new Watch { Value = "SC_Health", Name = "Health", Levels = At("health", 50, 25) },
            new Watch { Value = "SC_Oxygen", Name = "Oxygen", Levels = At("oxygen", 50, 25) },
            new Watch { Value = "SC_Hunger", Name = "Hunger", Levels = At("hunger", 20) },
            new Watch { Value = "SC_Thirst", Name = "Thirst", Levels = At("thirst", 20) },
        };

        // FoxVox refreshes the voice commands of any plugin it polls, so the polled variables live in ScShipAlerts.dll.
        // The two share these through the process: "SC.AlertsTick" (last poll), "SC.AlertsOn", "SC.LastAlert".
        private static bool Polled => AppDomain.CurrentDomain.GetData("SC.AlertsTick") is long tick && Environment.TickCount64 - tick < 30000;

        internal static void Start()
        {
            if (Interlocked.CompareExchange(ref _running, 1, 0) == 0) _ = Task.Run(Loop);
        }

        // Runs for as long as FoxVox does, but only reads and speaks while the library's alerts plugin is being polled.
        private static async Task Loop()
        {
            var active = false;
            while (true)
            {
                var wait = 1000;
                try
                {
                    AppDomain.CurrentDomain.SetData("SC.AlertsOn", On ? "True" : "False");
                    if (Polled != active) { active = !active; Log.Write(active ? "Alerts started" : "Alerts stopped"); if (active) LoadLevels(); }
                    if (active)
                    {
                        var values = await ShipVoice.Read().ConfigureAwait(false);
                        var text = Check(values, Environment.TickCount64);
                        if (text != null && On) { Last = text; AppDomain.CurrentDomain.SetData("SC.LastAlert", text); Speech.Say(text, true, Urgent); }
                        wait = values == null ? 2000 : 250;
                    }
                }
                catch (Exception e) { Log.Write("Alert check failed: " + e.Message); }
                await Task.Delay(wait).ConfigureAwait(false);
            }
        }

        // alert-levels.txt next to the DLL, e.g. "shields = 50, 25, 0". A missing or unusable line keeps the built-in levels.
        private static void LoadLevels()
        {
            var file = System.IO.Path.Combine(Log.Folder, "alert-levels.txt");
            if (System.IO.File.Exists(file)) UseLevels(System.IO.File.ReadAllLines(file));
        }

        internal static void UseLevels(string[] lines)
        {
            Levels.Clear();
            foreach (var line in lines)
            {
                var at = line.IndexOf('=');
                if (at < 0 || line.TrimStart().StartsWith("#")) continue;
                var levels = new List<int>();
                var good = true;
                foreach (var part in line.Substring(at + 1).Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
                    if (int.TryParse(part.TrimEnd('%'), out var n) && n >= 0 && n < 100) levels.Add(n); else good = false;
                var name = line.Substring(0, at).Trim().ToLowerInvariant();
                if (!good) { Log.Write("alert-levels.txt: cannot read \"" + line + "\", using the built-in levels"); continue; }
                levels.Sort((a, b) => b - a);
                Levels[name] = levels.ToArray();
            }
            _watches = Fresh();
            _body = FreshBody();
        }

        private static int[] At(string name, params int[] standard) => Levels.TryGetValue(name, out var own) ? own : standard;

        // One reading in, the warning to speak out (or null).
        internal static string Check(Dictionary<string, string> values, long time)
        {
            string T(string name) => values != null && values.TryGetValue(name, out var v) ? v : "";
            string text = null, hits = null;
            var warnHelmet = false;
            // No helmet where the air can't be breathed: said at once, then every 30 seconds until it is safe.
            if (T("SC_InGame") == "True" && T("SC_Helmet") == "Off" && T("SC_Breathable") == "False" && T("SC_Health") != "0")
            {
                if (_unsafeSince == 0) _unsafeSince = time;
                if (_unsafeSaid == 0 || time - _unsafeSaid >= 30000) { _unsafeSaid = time; warnHelmet = true; }
            }
            else { _unsafeSince = _unsafeSaid = 0; _tries = 0; }
            AskForHelmet(T, time);
            if (T("SC_Health") != "0") text = Run(_body, T, false, text); // nothing to warn about once dead
            if (T("SC_InShip") != "True") { foreach (var w in _watches) if (w.Value == "SC_Shields" || w.Value == "SC_Boost") w.Armed = false; Damage.Reset(); ShieldsFull(-1, false); }
            else
            {
                if (T("SC_Ship") != _ship) { _ship = T("SC_Ship"); _watches = Fresh(); Damage.Reset(); ShieldsFull(-1, false); }
                // Shields are off by design in NAV mode and when switched off.
                var shieldsUp = T("SC_Mode") == "SCM" && T("SC_ShieldsOn") == "True";
                text = Run(_watches, T, shieldsUp, text);
                hits = Damage.Check(T, shieldsUp && T("SC_ModeReady") == "True", time, LevelDue);
                if (ShieldsFull(int.TryParse(T("SC_Shields"), out var level) ? level : -1, shieldsUp)) hits = hits == null ? "Shields full." : hits + " Shields full.";
            }
            if (text != null) text = "Warning. " + text;
            if (hits != null) text = text == null ? hits : hits + " " + text;
            if (warnHelmet) text = text == null ? "Helmet! Helmet!" : "Helmet! Helmet! " + text;
            Urgent = Collision(T, time);
            return !Urgent ? text : text == null ? "Collision! Collision!" : "Collision! Collision! " + text;
        }

        // The ground is close: said at once, then every 3 seconds until the ship slows down or turns away. The ship data service
        // works out the seconds (collision.mjs), only above 50 m/s. "collision =" in alert-levels.txt sets how many; empty = never.
        private static bool Collision(Func<string, string> T, long time)
        {
            var limit = At("collision", 10);
            if (limit.Length == 0 || T("SC_InShip") != "True" || !int.TryParse(T("SC_Impact"), out var seconds) || seconds < 0 || seconds > limit[0]) return false;
            if (_collisionSaid != 0 && time - _collisionSaid < RepeatCollision) return false;
            _collisionSaid = time;
            return true;
        }

        // True once when the shields are full again after having been low: after a fight, or charged up after NAV mode.
        // Both must last two readings. Small dips say nothing. "shields full =" in alert-levels.txt sets how low is low; empty = never.
        private static bool ShieldsFull(int now, bool shieldsUp)
        {
            var low = At("shields full", 90);
            if (!shieldsUp || low.Length == 0) { _drained = false; _sameShields = 0; return false; }
            if (now < 0) return false;
            if (_drained ? now < 100 : now > low[0]) { _sameShields = 0; return false; }
            if (++_sameShields < 2) return false;
            _sameShields = 0;
            _drained = !_drained;
            return !_drained;
        }

        // True when a level warning for this value has just been said or is about to be, so the hit isn't announced on top of it.
        private static bool LevelDue(string value, int now)
        {
            foreach (var w in _watches)
                if (w.Value == value && w.Armed) foreach (var level in w.Levels) if (now <= level && (level < w.Said || w.JustSaid)) return true;
            return false;
        }

        // Asks FoxVox to press the helmet key. The key also takes a helmet off, so only while the helmet is known to hang on the
        // suit's hook, only on foot, 5 seconds apart and at most 3 times until it is safe again. Putting it on takes about 3.
        private static void AskForHelmet(Func<string, string> T, long time)
        {
            var hanging = T("SC_Helmet") == "Off" && T("SC_HelmetOnHook") == "True" && (T("SC_Doing") == "On Foot" || T("SC_Doing") == "Eva");
            var ready = hanging && On && _unsafeSince != 0;
            AppDomain.CurrentDomain.SetData("SC.HelmetReady", ready);
            if (!ready || _tries >= 3 || (_tries > 0 && time - _asked < 5000)) return;
            _tries++;
            _asked = time;
            AppDomain.CurrentDomain.SetData("SC.HelmetRequest", Environment.TickCount64);
            Log.Write("Asked FoxVox to put the helmet on, try " + _tries);
        }

        private static string Run(Watch[] watches, Func<string, string> T, bool shieldsUp, string text)
        {
            foreach (var w in watches)
            {
                w.JustSaid = false;
                if (!int.TryParse(T(w.Value), out var now) || now < 0) continue;
                if (w.Value == "SC_Shields")
                {
                    if (!shieldsUp) { w.Armed = false; w.Said = 101; w.Low = 0; continue; }
                    if (w.Levels.Length == 0) continue;
                    if (now >= Math.Min(100, w.Levels[0] + Recover)) w.Armed = true;
                    if (!w.Armed) continue;
                }
                if (w.Value == "SC_Boost" && !w.Armed)
                {
                    if (w.Levels.Length > 0 && now >= Math.Min(100, w.Levels[0] + Recover)) w.Armed = true;
                    else continue;
                }
                if (w.Said <= 100 && now >= Math.Min(100, w.Said + Recover))
                {
                    var up = 101; // recovered: forget the levels now well below the value
                    foreach (var level in w.Levels) if (now < Math.Min(100, level + Recover)) up = level;
                    w.Said = up;
                }
                var hit = 101;
                foreach (var level in w.Levels) if (now <= level) hit = level;
                if (hit >= w.Said) { w.Low = 0; continue; }
                if (++w.Low < 2) continue; // must last two readings, so one odd value says nothing
                w.Low = 0;
                w.Said = hit;
                w.JustSaid = true;
                text = (text == null ? "" : text + " ") + (now == 0 && w.Name == "Shields" ? "Shields down." : $"{w.Name} {now} percent.");
            }
            return text;
        }
    }

    /// <summary>voice-log.txt next to the DLL: what FoxVox sent and what was answered. Starts over at 200 KB.</summary>
    internal static class Log
    {
        private static readonly object Gate = new object();
        internal static string Folder => System.IO.Path.GetDirectoryName(typeof(Log).Assembly.Location) is { Length: > 0 } dir ? dir : System.IO.Path.GetTempPath();
        internal static void Write(string text)
        {
            try
            {
                lock (Gate)
                {
                    var file = System.IO.Path.Combine(Folder, "voice-log.txt");
                    if (System.IO.File.Exists(file) && new System.IO.FileInfo(file).Length > 200000) System.IO.File.Delete(file);
                    System.IO.File.AppendAllText(file, $"{DateTime.Now:HH:mm:ss} {text}\r\n");
                }
            }
            catch { /* logging must never stop an answer */ }
        }
    }

    /// <summary>Speaks with the default Windows voice and sound output. A new answer replaces the one being spoken.</summary>
    internal static class Speech
    {
        private static readonly BlockingCollection<(string Text, bool Alert, bool Now)> Queue = new BlockingCollection<(string Text, bool Alert, bool Now)>();
        private static bool _started;
        internal static int Volume = 100;
        internal static int Spoken;
        internal static string Error;

        // An alert waits for what is being said; an answer or an urgent alert replaces it.
        internal static void Say(string text, bool alert = false, bool now = false)
        {
            lock (Queue)
            {
                if (!_started)
                {
                    _started = true;
                    var thread = new Thread(Run) { IsBackground = true, Name = "Ship voice" };
                    thread.SetApartmentState(ApartmentState.MTA);
                    thread.Start();
                }
            }
            Queue.Add((text, alert, now));
        }

        private static void Run()
        {
            object voice = null;
            foreach (var (text, alert, now) in Queue.GetConsumingEnumerable())
            {
                try
                {
                    voice ??= Activator.CreateInstance(Type.GetTypeFromProgID("SAPI.SpVoice", true));
                    var type = voice.GetType();
                    type.InvokeMember("Volume", BindingFlags.SetProperty, null, voice, new object[] { Volume });
                    type.InvokeMember("Speak", BindingFlags.InvokeMethod, null, voice, new object[] { text, alert && !now ? 1 | 16 : 1 | 2 | 16 }); // async, plain text (2 = replace)
                    Spoken++;
                    Log.Write((alert ? "Alert: " : "Said: ") + text);
                }
                catch (Exception e) { Error = (e.InnerException ?? e).Message; voice = null; Log.Write("Speech failed: " + Error); }
            }
        }
    }
}
