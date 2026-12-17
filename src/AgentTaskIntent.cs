using System;
using System.Linq;
using System.Text;
using System.Collections.Generic;

namespace kok {
    // Measurement unit of a requested length bound (v0.12.2 C-A / review #9). "字符" and "汉字" must never be
    // conflated: an all-English document of 149 characters is not 149 Chinese characters.
    // Public because AgentDeliveryRequirement (public, persisted in the task journal) exposes a lengthUnit field.
    public enum AgentMeasureUnit { None = 0, Hanzi = 1, Characters = 2, Words = 3 }

    // Single-message diagnostics for pre-v0.17 integrations.
    internal sealed class AgentRequirementSegment {
        public int? Pages;
        public bool Presentation, NegatesPresentation, Edit, CancelEdit, CancelLength;
    }

    // The CURRENT effective task contract: goal + every adjustment applied in user-message order.
    internal sealed class AgentTaskContract {
        public bool RequiresDocument, RequiresPresentation;
        public string RequiredDocumentFormat = "";
        public int RequestedPages;
        public int MinLength, MaxLength;
        public AgentMeasureUnit LengthUnit;
        public bool RequiresTargetedEdit;
        public string EditVersionHint = "";
        public bool RequiresFullSourceCoverage;
        public List<string> RequiredSourceIds = new List<string>();
        public List<string> RequiredSections = new List<string>();
        public List<string> ForbiddenArtifacts = new List<string>();
        public bool ChatOnly;
        public int RequiredCount = 1;
        public bool? CodeVerification;
        public string Purpose = "", Audience = "";
    }

    internal static class AgentTaskIntent {
        sealed class ActionsReply {
            public string positive = "";
            public bool isPresentation = false;
        }

        sealed class Diagnostic {
            public string positive = "";
            public bool isPresentation = false;
            public bool negatesPresentation = false;
            public bool cancelEditMarker = false;
            public bool chat = false;
            public int pages = 0;
            public int min = 0;
            public int max = 0;
            public AgentMeasureUnit unit = AgentMeasureUnit.None;
            public bool cancelled = false;
            public string format = "";
            public List<string> sources = null;
        }

        static readonly object CacheGate = new object();
        static readonly Dictionary<string, ActionsReply> ActionsCache = new Dictionary<string, ActionsReply>(StringComparer.Ordinal);

        static ActionsReply QueryActions(string text) {
            if (String.IsNullOrWhiteSpace(text)) return new ActionsReply();
            lock (CacheGate) {
                ActionsReply cached;
                if (ActionsCache.TryGetValue(text, out cached)) return cached;
            }
            var reply = AgentResearchKernel.RunLocal<ActionsReply>("legacy_actions", new { text }, 2000000);
            lock (CacheGate) {
                if (ActionsCache.Count >= 256) ActionsCache.Clear();
                ActionsCache[text] = reply;
            }
            return reply;
        }

        internal static string Actions(string text) {
            if (String.IsNullOrWhiteSpace(text)) return "";
            try { return QueryActions(text).positive ?? ""; } catch { return text; }
        }

        internal static string Combined(string goal, IEnumerable<string> adjustments) {
            var builder = new StringBuilder(goal ?? "");
            if (adjustments != null) foreach (string item in adjustments) {
                if (String.IsNullOrWhiteSpace(item)) continue;
                builder.Append('\n').Append(Actions(item));
            }
            return builder.ToString();
        }

        internal static bool IsPresentation(string text) {
            if (String.IsNullOrWhiteSpace(text)) return false;
            try { return QueryActions(text).isPresentation; } catch { return false; }
        }

        static Diagnostic Inspect(string text, List<string> allowed = null) {
            return AgentBusinessCore.Invoke<Diagnostic>("legacy_message", new {
                raw = text ?? "",
                allowed = allowed ?? new List<string>()
            });
        }

        internal static bool ChatOnly(string text) { return Inspect(text).chat; }
        internal static int RequestedPages(string text) { return Inspect(text).pages; }
        internal static List<string> ReferencedSourceIds(List<string> allowed, string text) {
            var ids = (allowed ?? new List<string>()).Where(id => !String.IsNullOrEmpty(id)).Distinct().ToList();
            return Inspect(text, ids).sources ?? ids;
        }
        internal static void RequestedLength(string text, out int minChars, out int maxChars) {
            var info = Inspect(text);
            minChars = info.min; maxChars = info.max;
        }
        internal static AgentMeasureUnit RequestedLengthUnit(string text) { return Inspect(text).unit; }
        internal static string RequestedFormat(string text) { return Inspect(text).format; }

        internal static string NormalizedWorkflow(string goal) {
            try { return IsPresentation(goal) ? "slides" : ""; } catch { return ""; }
        }

        internal static AgentRequirementSegment ParseSegment(string text) {
            var raw = text ?? "";
            var contract = Current(new AgentTaskOptions { goal = raw });
            var diag = Inspect(raw);
            return new AgentRequirementSegment {
                Pages = contract.RequestedPages > 0 ? (int?)contract.RequestedPages : null,
                Presentation = contract.RequiresPresentation,
                NegatesPresentation = diag.negatesPresentation,
                Edit = contract.RequiresTargetedEdit,
                CancelEdit = diag.cancelEditMarker && !contract.RequiresTargetedEdit,
                CancelLength = diag.cancelled
            };
        }

        internal static AgentTaskContract Current(AgentTaskOptions o, IEnumerable<string> adjustments = null) {
            if (o == null) return new AgentTaskContract();
            if (o.businessVersion >= 1) return AgentBusinessCore.Plan(o, adjustments).contract;
            var allowed = (o.allowed ?? new List<string>()).Where(id => !String.IsNullOrEmpty(id)).Distinct().ToList();
            var updates = (adjustments ?? Enumerable.Empty<string>()).Where(s => !String.IsNullOrWhiteSpace(s)).ToArray();
            var input = new {
                goal = o.goal ?? "",
                adjustments = updates,
                allowed,
                scope = new { mode = allowed.Count > 0 ? "selected" : "all" }
            };
            var key = Library.Json.Serialize(input);
            lock (o) {
                if (o.legacyContractKey == key && o.legacyContract != null) return o.legacyContract;
                var contract = AgentBusinessCore.Invoke<AgentTaskContract>("legacy_contract", input);
                contract.RequiredSourceIds = contract.RequiredSourceIds.Where(allowed.Contains).Distinct().ToList();
                o.legacyContractKey = key;
                return o.legacyContract = contract;
            }
        }
    }
}
