using System;
using System.IO;
using System.Linq;
using System.Collections.Generic;

namespace kok {
    // Native cron-style schedules for the Agent. A schedule only starts a normal task; every task
    // still follows the approval policy, scope and budget it was saved with.
    public class AgentSchedule {
        public string id, goal, cron, created = "", lastRun = "";
        public bool enabled;
        public AgentScope scope = new AgentScope();
        public int budget = 14000, requestLimit = 8;
    }

    internal static class AgentSchedules {
        internal const int MaxSchedules = 20;
        internal static readonly int[] Budgets = { 6000, 14000, 24000, 48000, 64000 };

        internal sealed class WallTime {
            public int year = 0, month = 0, day = 0, hour = 0, minute = 0, second = 0;
        }

        internal sealed class ValidateReply {
            public bool ok = false;
            public string goal = "", cron = "", error = "";
        }

        sealed class EvaluateReply {
            public Dictionary<string, WallTime> nextRuns = null;
            public string dueId = null;
        }

        static object Wall(DateTime dt) {
            return new { year = dt.Year, month = dt.Month, day = dt.Day, hour = dt.Hour, minute = dt.Minute, second = dt.Second };
        }

        static object TryWall(string raw) {
            DateTime parsed;
            return !String.IsNullOrWhiteSpace(raw) && DateTime.TryParse(raw, out parsed) ? Wall(parsed) : null;
        }

        static EvaluateReply Evaluate(List<AgentSchedule> rows, DateTime now) {
            var payload = rows.Select(s => new {
                id = s.id ?? "",
                cron = s.cron ?? "",
                enabled = s.enabled,
                lastRun = TryWall(s.lastRun),
                created = TryWall(s.created)
            }).ToArray();
            return AgentResearchKernel.RunLocal<EvaluateReply>("schedule_evaluate", new { schedules = payload, now = Wall(now) }, 500000);
        }

        internal static AgentSchedule Due(Library library, DateTime now) {
            var rows = List(library);
            if (rows.Count == 0) return null;
            var reply = Evaluate(rows, now);
            return String.IsNullOrEmpty(reply.dueId) ? null : rows.FirstOrDefault(s => s.id == reply.dueId);
        }

        internal static List<AgentSchedule> List(Library library) {
            return library.AgentScheduleList();
        }

        internal static object View(Library library) {
            var rows = List(library).OrderBy(s => s.created, StringComparer.Ordinal).ToList();
            if (rows.Count == 0) return new object[0];
            var eval = Evaluate(rows, DateTime.Now);
            return rows.Select(s => {
                WallTime w = null;
                if (eval.nextRuns != null) eval.nextRuns.TryGetValue(s.id ?? "", out w);
                string nextRun = w == null ? "" : new DateTime(w.year, w.month, w.day, w.hour, w.minute, w.second, DateTimeKind.Local).ToString("o");
                return new { schedule = s, nextRun };
            }).ToArray();
        }
    }

    public partial class Library {
        public List<AgentSchedule> AgentScheduleList() {
            lock (gate) {
                var result = new List<AgentSchedule>();
                object value;
                if (Db.settings == null || !Db.settings.TryGetValue("agentSchedules", out value) || value == null) return result;
                try { var rows = Json.Deserialize<List<AgentSchedule>>(Convert.ToString(value)); if (rows != null) result.AddRange(rows.Where(row => row != null && AgentJournal.ValidId(row.id))); } catch {}
                return result;
            }
        }
        public AgentSchedule SaveAgentSchedule(AgentSchedule schedule) {
            if (schedule == null) throw new InvalidDataException("计划任务无效。");
            lock (gate) {
                var rows = AgentScheduleList();
                var check = AgentResearchKernel.RunLocal<AgentSchedules.ValidateReply>("schedule_validate", new {
                    schedule,
                    existingIds = rows.Select(r => r.id).ToArray(),
                    maxSchedules = AgentSchedules.MaxSchedules,
                    maxRounds = AgentRules.MaxRounds
                }, 200000);
                if (!check.ok) throw new InvalidDataException(String.IsNullOrEmpty(check.error) ? "计划任务无效。" : check.error);
                if (schedule.scope == null) schedule.scope = new AgentScope();
                if (String.IsNullOrWhiteSpace(schedule.id)) schedule.id = Guid.NewGuid().ToString("N");
                if (String.IsNullOrWhiteSpace(schedule.created)) schedule.created = DateTime.Now.ToString("o");
                schedule.goal = check.goal; schedule.cron = check.cron;
                int index = rows.FindIndex(row => row.id == schedule.id);
                if (index >= 0) { schedule.created = rows[index].created; schedule.lastRun = rows[index].lastRun; rows[index] = schedule; } else rows.Add(schedule);
                if (Db.settings == null) Db.settings = new Dictionary<string, object>();
                Db.settings["agentSchedules"] = Json.Serialize(rows);
                Save(false);
                return schedule;
            }
        }
        public void MarkAgentScheduleRun(string id, DateTime when) {
            lock (gate) {
                var rows = AgentScheduleList();
                var row = rows.FirstOrDefault(x => x.id == id);
                if (row == null) return;
                row.lastRun = when.ToString("o");
                if (Db.settings == null) Db.settings = new Dictionary<string, object>();
                Db.settings["agentSchedules"] = Json.Serialize(rows);
                Save(false);
            }
        }
        public bool DeleteAgentSchedule(string id) {
            lock (gate) {
                var rows = AgentScheduleList();
                if (rows.RemoveAll(row => row.id == id) == 0) return false;
                if (Db.settings == null) Db.settings = new Dictionary<string, object>();
                Db.settings["agentSchedules"] = Json.Serialize(rows);
                Save(false);
                return true;
            }
        }
    }
}
