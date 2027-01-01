using System;
using System.Collections.Generic;
using System.Net.Http;
using System.Threading;
using System.Threading.Tasks;

namespace ScShipFoxVox
{
    /// <summary>FoxVox plugin: Star Citizen ship values from the ship page's server. Read-only; talks to this PC only.</summary>
    public static class ShipData
    {
        private const string Address = "http://127.0.0.1:4190/values";
        private static readonly HttpClient Http = new HttpClient(new SocketsHttpHandler { UseProxy = false, AllowAutoRedirect = false }) { Timeout = TimeSpan.FromSeconds(2) };
        private static readonly object Gate = new object();
        private static Dictionary<string, string> _last = Start();
        private static long _asked;
        private static bool _running;

        /// <summary>FoxVox polls this. It returns the newest values at once; reading happens in the background.</summary>
        public static Dictionary<string, string> GetShipData()
        {
            lock (Gate)
            {
                _asked = Environment.TickCount64;
                if (!_running) { _running = true; _ = Task.Run(ReadLoop); }
                return new Dictionary<string, string>(_last);
            }
        }

        // Every name exists from the first call, so FoxVox can list them before the server answers (same names as values.mjs).
        private static Dictionary<string, string> Start()
        {
            var values = new Dictionary<string, string>();
            foreach (var name in "SC_Connected SC_InGame SC_InShip SC_Landed SC_Lights SC_PowerOn SC_EnginesOn SC_WeaponsReady SC_Armistice SC_ShieldsOn SC_HelmetOnHook SC_ModeReady".Split(' ')) values[name] = "False";
            foreach (var name in "SC_Hull SC_Shields SC_HydrogenFuel SC_QuantumFuel SC_Boost SC_Speed SC_Impact SC_Heading SC_Decoys SC_Noise SC_QuantumSpool SC_QuantumEta SC_Health SC_Oxygen SC_Thirst SC_Hunger SC_CrimeStat".Split(' ')) values[name] = "-1";
            foreach (var name in "SC_Ship SC_Mode SC_Gear SC_Doors SC_DoorLock SC_QuantumState SC_QuantumDestination SC_Doing SC_OperatorMode SC_Location SC_Helmet SC_Breathable SC_ShieldFaces SC_Faults SC_Elevator".Split(' ')) values[name] = "None";
            return values;
        }

        // Reads four times a second, and stops 10 seconds after FoxVox last asked.
        private static async Task ReadLoop()
        {
            while (true)
            {
                Dictionary<string, string> next = null;
                try { next = Parse(await Http.GetStringAsync(Address).ConfigureAwait(false)); } catch { /* page server not running */ }
                lock (Gate)
                {
                    if (next != null && next.ContainsKey("SC_Connected")) _last = next;
                    else foreach (var key in new List<string>(_last.Keys)) _last[key] = Unknown(_last[key]);
                    if (Environment.TickCount64 - _asked > 10000) { _running = false; return; }
                }
                await Task.Delay(next != null ? 250 : 2000).ConfigureAwait(false);
            }
        }

        // Without the server, old readings must not look current: keep every name but clear its value.
        private static string Unknown(string value)
            => value == "True" || value == "False" ? "False" : double.TryParse(value, out _) ? "-1" : "None";

        private static Dictionary<string, string> Parse(string text)
        {
            var values = new Dictionary<string, string>();
            foreach (var line in text.Split('\n'))
            {
                var at = line.IndexOf('=');
                if (at > 0) values[line.Substring(0, at)] = line.Substring(at + 1).Trim();
            }
            return values;
        }
    }
}
