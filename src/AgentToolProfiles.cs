using System.Collections.Generic;
using System.Linq;

namespace kok {
    // The TypeScript planner owns category selection. Replay without a library must not invent permissions.
    internal static class AgentToolProfiles {
        internal static List<string> ForTask(AgentTaskOptions o,Library library,IEnumerable<string> adjustments=null){
            if(o==null)return new List<string>();
            IEnumerable<string> names;
            if(o.businessVersion>=1)names=AgentBusinessCore.Plan(o,adjustments).tools;
            else if((!o.allowedToolsAuto&&o.allowedTools!=null)||library==null)
                names=o.allowedTools??new List<string>();
            else {
                if(o.businessEnvironment==null)o.businessEnvironment=AgentBusinessCore.EnvironmentFor(o,library);
                names=AgentBusinessCore.Plan(o,adjustments).tools;
            }
            return names.Distinct().Where(name=>AgentRules.Tools.Any(t=>t.Name==name)
                &&(library==null||ModuleRegistry.Builtins.ToolEnabled(name,library))).ToList();
        }
    }
}
