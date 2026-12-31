using System;
using System.Collections.Generic;

namespace ScShipAlerts
{
    /// <summary>FoxVox polls this. It tells the voice plugin the library is open, and shows the alert state as variables.
    /// Separate from the voice plugin because FoxVox reloads the voice commands of a plugin it polls.</summary>
    public static class ShipAlerts
    {
        public static Dictionary<string, string> GetAlertState()
        {
            var shared = AppDomain.CurrentDomain;
            shared.SetData("SC.AlertsTick", Environment.TickCount64);
            // True for a single poll, so the key is pressed once; dropped if the helmet has moved or the request is old.
            var put = shared.GetData("SC.HelmetRequest") is long asked && Environment.TickCount64 - asked < 5000 && shared.GetData("SC.HelmetReady") is true;
            shared.SetData("SC.HelmetRequest", null);
            return new Dictionary<string, string>
            {
                ["SC_PutHelmetOn"] = put ? "True" : "False",
                ["SC_AlertsOn"] = shared.GetData("SC.AlertsOn") as string ?? "False",
                ["SC_LastAlert"] = shared.GetData("SC.LastAlert") as string ?? "None",
            };
        }
    }
}
