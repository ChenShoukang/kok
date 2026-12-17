using System.Collections.Generic;
using System.Linq;

namespace kok {
    // The TypeScript planner owns category selection. Replay without a library must not invent permissions.
    internal static class AgentToolProfiles {
        internal static List<string> ForTask(AgentTaskOptions o,Library library,IEnumerable<string> adjustments=null){
            if(o==null)return new List<string>();
            IEnumerable<string> names;
            if(o.businessVersion>=1)names=AgentBusinessCore.Plan(o,adjustments).tools;
            else if(!o.allowedToolsAuto&&o.allowedTools!=null)names=o.allowedTools;
            else if(library==null){
                // Project the derived deliverables for legacy journals. The live host
                // always plans again with the actual library and module policy.
                var replay=new List<string>(o.allowedTools??Enumerable.Empty<string>());
                if(o.allowedToolsAuto&&o.delivery!=null){
                    replay.RemoveAll(name=>name=="create_document"||name=="create_presentation"||name=="copy_presentation");
                    if(o.delivery.requiresDocumentArtifact)replay.Add("create_document");
                    if(o.delivery.requiresPresentationArtifact)replay.AddRange(new[]{"create_presentation","copy_presentation"});
                }
                names=replay;
            }
            else {
                if(o.businessEnvironment==null)o.businessEnvironment=AgentBusinessCore.EnvironmentFor(o,library);
                names=AgentBusinessCore.Plan(o,adjustments).tools;
            }
            return names.Distinct().Where(name=>AgentRules.Tools.Any(t=>t.Name==name)
                &&(library==null||ModuleRegistry.Builtins.ToolEnabled(name,library))).ToList();
        }
    }
}
