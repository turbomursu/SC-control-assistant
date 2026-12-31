using System;
using System.Collections.Generic;

namespace ScShipVoice
{
    /// <summary>Says what was hit: shields (which face, if the ship has several), hull, and systems whose warning light came on with a hull hit.
    /// The game sends no damage per ship part, so this is as exact as it gets.</summary>
    internal static class Damage
    {
        private const int Quiet = 5000;       // the same thing is not said again sooner than this
        private const int ShieldDrop = 2;     // percent; smaller changes can be power settings or rounding
        private const int LightAfterHit = 5000, LightBeforeHit = 2000;

        private static int[] _faces;          // highest level since the last hit, per shield face
        private static bool _dropSeen;        // a shield drop must last two readings: it also falls when the mode changes
        private static int _hull = -1;
        private static long _shieldSaid, _hullSaid, _hullHit;
        private static readonly Dictionary<string, long> Lit = new Dictionary<string, long>();
        private static readonly HashSet<string> Told = new HashSet<string>();

        internal static void Reset()
        {
            _faces = null; _dropSeen = false; _hull = -1;
            _shieldSaid = _hullSaid = _hullHit = 0;
            Lit.Clear(); Told.Clear();
        }

        internal static string Check(Func<string, string> T, bool shieldsUp, long time, Func<string, int, bool> levelDue)
        {
            var said = new List<string>();
            Shields(T, shieldsUp, time, levelDue, said);
            Hull(T, time, levelDue, said);
            Systems(T, time, said);
            return said.Count == 0 ? null : string.Join(" ", said);
        }

        private static void Shields(Func<string, string> T, bool up, long time, Func<string, int, bool> levelDue, List<string> said)
        {
            var parts = T("SC_ShieldFaces").Split(',');
            var now = new int[parts.Length];
            for (var i = 0; i < parts.Length; i++) if (!int.TryParse(parts[i], out now[i]) || now[i] < 0) up = false;
            if (!up) { _faces = null; _dropSeen = false; return; }
            if (_faces == null || _faces.Length != now.Length) { _faces = now; _dropSeen = false; return; }
            var worst = -1;
            for (var i = 0; i < now.Length; i++)
            {
                if (now[i] > _faces[i]) _faces[i] = now[i];
                if (_faces[i] - now[i] >= ShieldDrop && (worst < 0 || _faces[i] - now[i] > _faces[worst] - now[worst])) worst = i;
            }
            if (worst < 0) { _dropSeen = false; return; }
            if (!_dropSeen) { _dropSeen = true; return; }
            _dropSeen = false;
            _faces = now;
            var all = int.TryParse(T("SC_Shields"), out var level) ? level : now[worst];
            if (levelDue("SC_Shields", all)) { _shieldSaid = time; return; }
            if (_shieldSaid != 0 && time - _shieldSaid < Quiet) return;
            _shieldSaid = time;
            said.Add(now.Length > 1 ? $"Shield face {worst + 1} hit, {now[worst]} percent." : $"Shields hit, {now[0]} percent.");
        }

        private static void Hull(Func<string, string> T, long time, Func<string, int, bool> levelDue, List<string> said)
        {
            if (!int.TryParse(T("SC_Hull"), out var now) || now < 0) return;
            var before = _hull;
            _hull = now;
            if (before < 0 || now >= before) return;
            _hullHit = time;
            if (levelDue("SC_Hull", now)) { _hullSaid = time; return; }
            if (_hullSaid != 0 && time - _hullSaid < Quiet) return;
            _hullSaid = time;
            said.Add($"Hull hit, {now} percent.");
        }

        private static void Systems(Func<string, string> T, long time, List<string> said)
        {
            var lit = new HashSet<string>();
            foreach (var name in T("SC_Faults").Split(',')) if (name.Length > 0 && name != "None") lit.Add(name);
            foreach (var name in new List<string>(Lit.Keys)) if (!lit.Contains(name)) { Lit.Remove(name); Told.Remove(name); }
            foreach (var name in lit)
            {
                if (!Lit.TryGetValue(name, out var since)) Lit[name] = since = time;
                if (_hullHit == 0 || Told.Contains(name) || since < _hullHit - LightBeforeHit || since > _hullHit + LightAfterHit) continue;
                Told.Add(name);
                said.Add(name + " fault.");
            }
        }
    }
}
