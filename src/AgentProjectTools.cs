using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Threading;

namespace kok {
    // Workspace registration and Windows data access. Ranking and impact analysis run in the TS worker.
    internal static class AgentProjectTools {
        internal static IEnumerable<AgentToolSpec> Tools() {
            yield return Lookup("search_projects", "查找项目", "Search existing projects by a short project, source or artifact name. Omit query for recent projects. Read only.",
                "query", AgentRules.Str("Short name or keyword", 100));
            yield return Lookup("inspect_project", "检查项目影响", "Check saved sources and affected artifacts, including indirect impacts. Use an ID from search_projects, or omit for the current project. Read only.",
                "project_id", AgentRules.Str("Project ID, not a file ID", 32));
        }

        static AgentToolSpec Lookup(string name, string title, string description, string key, object field) {
            var properties = AgentRules.Props(key,field);
            var schema = CapabilitySchema.Obj(properties);
            return new AgentToolSpec { Name=name, Title=title, Signature=name+"{"+key+"?}", Description=description,
                Properties=properties, Required=Array.Empty<string>(), Requires=Need.NormalLibrary, CapabilityId="workspace."+name,
                Validate=(action,exists)=>CapabilitySchema.Check(schema,action.args) };
        }
    }

    public partial class Library {
        internal SpaceRecord[] ProjectIndex() {
            lock(gate) return Db.workspace.spaces.Where(p=>p.kind=="project").ToArray();
        }
        internal string SavedPosterName(string id) {
            try {
                var row=Json.Deserialize<Dictionary<string,object>>(File.ReadAllText(ManagedImageProjectFile(id).path));
                return ModuleContext.Text(AgentTaskState.Get<Dictionary<string,object>>(row,"recipe"),"name");
            } catch (Exception) { return ""; }
        }
    }

    public partial class AgentService {
        Dictionary<string,object> ReadProjectLookup(AgentTaskState task, AgentCall call, CancellationToken token) {
            var options=task.options;
            bool restricted=options.scope?.mode!="all";
            string current=options.projectId??"";
            if (!String.IsNullOrEmpty(options.parentTaskId) || !String.IsNullOrEmpty(options.revisionArtifactId)
                || restricted && current=="") throw new AgentFailure("policy","当前资料范围不允许查询项目。");
            var allowed=new HashSet<string>(task.TaskScope);
            object Describe(string id) {
                var item=normalLibrary.Find(id);
                if(item!=null && allowed.Contains(id))
                    return new { id, name=ProjectText(item.name,100,""), kind=normalLibrary.ProjectRevisionKind(id) };
                if(!restricted && item==null && normalLibrary.ProjectRevisionKind(id)=="image")
                    return new { id, name=ProjectText(normalLibrary.SavedPosterName(id),100,"海报工程"), kind="image" };
                return null;
            }
            object Summary(SpaceRecord p) {
                token.ThrowIfCancellationRequested();
                return new { p.id, name=ProjectText(p.name,100,"未命名"), p.status, updated=p.updated??p.created??"",
                    materials=(p.members??new List<string>()).Select(Describe).Where(x=>x!=null).ToArray(),
                    artifacts=(p.artifacts??new List<string>()).Select(Describe).Where(x=>x!=null).ToArray() };
            }
            var projects=normalLibrary.ProjectIndex().Where(p=>current=="" || p.id==current);
            if(call.tool=="search_projects")
                return AgentBusinessCore.Invoke<Dictionary<string,object>>("project_lookup",new {
                    query=ModuleContext.Text(call.args,"query"), projects=projects.Select(Summary).ToArray() });
            string id=ModuleContext.Text(call.args,"project_id");
            if(id=="")id=current;
            var project=projects.FirstOrDefault(p=>p.id==id);
            if(project==null)throw new AgentFailure("policy","请先在允许的范围内查找项目。");
            var history=ProjectArtifactHistory(id,token,allowed,restricted);
            return AgentBusinessCore.Invoke<Dictionary<string,object>>("project_lookup",new { project=Summary(project),history,restricted });
        }
    }
}
