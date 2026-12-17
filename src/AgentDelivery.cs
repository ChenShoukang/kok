using System;
using System.Linq;
using System.Collections.Generic;

namespace kok {
    // Host-owned delivery acceptance requirement projected from the single CURRENT task contract.
    public class AgentDeliveryRequirement {
        public string kind = "read";
        public bool requiresArtifact;
        public bool artifactIsPresentation;
        public int requestedPages;
        public bool requiresFullSourceCoverage;
        public bool requiresTargetedEdit;
        public List<string> requiredSourceIds = new List<string>();
        public List<string> requiredSections = new List<string>();
        public List<string> excludedDeliverables = new List<string>();
        public string purpose = "", audience = "";
        public bool requiresDocumentArtifact;
        public bool requiresPresentationArtifact;
        public bool chatOnly;
        public int minChars, maxChars;
        public AgentMeasureUnit lengthUnit = AgentMeasureUnit.None;
        public string requiredFormat = "";
        public int requiredCount = 1;
    }

    internal static class AgentDeliveryRules {
        internal static AgentDeliveryRequirement Derive(AgentTaskOptions o) { return Derive(o, null); }
        internal static AgentDeliveryRequirement Derive(AgentTaskOptions o, IEnumerable<string> adjustments) {
            if (o == null) return new AgentDeliveryRequirement();
            var adjustmentList = (adjustments ?? Enumerable.Empty<string>()).Where(item => !String.IsNullOrWhiteSpace(item)).ToList();
            try {
                AgentTaskContract contract = AgentTaskIntent.Current(o, adjustmentList);
                bool readOnly = o.intent == "discuss" || o.approvalPolicy == "read_only";
                return AgentResearchKernel.RunLocal<AgentDeliveryRequirement>(
                    "derive_delivery",
                    new { contract, artifactReviewVersion = o.artifactReviewVersion, readOnly },
                    1000000
                ) ?? new AgentDeliveryRequirement();
            } catch {
                if (o.businessVersion >= 1) throw;
                var allowed = (o.allowed ?? new List<string>()).Where(id => !String.IsNullOrEmpty(id)).Distinct(StringComparer.Ordinal).ToList();
                return new AgentDeliveryRequirement {
                    requiredSourceIds = allowed,
                    requiresFullSourceCoverage = AgentTaskIntent.Actions(AgentTaskIntent.Combined(o.goal, adjustmentList)).IndexOf("全文", StringComparison.Ordinal) >= 0
                };
            }
        }

        internal static int MeasuredChars(string text) { return MeasuredLength(text, AgentMeasureUnit.Hanzi); }

        internal static int MeasuredLength(string text, AgentMeasureUnit unit) {
            if (String.IsNullOrWhiteSpace(text)) return 0;
            var counts = AgentBusinessCore.Invoke<Dictionary<string, int>>("measure_body", text);
            return counts[unit == AgentMeasureUnit.Characters ? "characters" : unit == AgentMeasureUnit.Words ? "words" : "hanzi"];
        }

        internal static object GuidanceContext(AgentTaskOptions o) {
            return new {
                o.videoExportFormat,
                o.videoTranslationLanguage,
                o.videoSubtitleGeneration,
                videoProject = AgentVideoProjectTools.Target(o) != "",
                imageProject = AgentImageProjectTools.Target(o) != "",
                reviewSections = o.artifactReviewVersion >= 2,
                readOnly = o.intent == "discuss" || o.approvalPolicy == "read_only"
            };
        }

        internal static string Instructions(AgentTaskState task) {
            if (task == null || task.options == null) return "";
            var o = task.options;
            if (o.businessVersion >= 1) return AgentBusinessCore.Plan(o, task.adjustments).deliveryGuidance;
            var input = new { contract = AgentTaskIntent.Current(o, task.adjustments), context = GuidanceContext(o) };
            string key = Library.Json.Serialize(input);
            lock (o) {
                if (o.legacyGuidanceKey == key) return o.legacyGuidance;
                o.legacyGuidance = AgentBusinessCore.Invoke<string>("delivery_guidance", input);
                o.legacyGuidanceKey = key;
                return o.legacyGuidance;
            }
        }
    }

    public partial class AgentService {
        internal void PrepareDelivery(AgentTaskOptions o) {
            if (o == null) return;
            try {
                o.delivery = AgentDeliveryRules.Derive(o);
                if (o.allowedTools == null) o.allowedToolsAuto = true;
            } catch {
                o.delivery = new AgentDeliveryRequirement { requiredSourceIds = (o.allowed ?? new List<string>()).ToList() };
            }
        }
    }
}
