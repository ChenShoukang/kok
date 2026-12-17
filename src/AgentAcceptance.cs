using System;
using System.IO;
using System.Linq;
using System.Collections.Generic;

namespace kok {
    // Legacy tasks keep the single-file check. Current tasks send per-file evidence to TypeScript.
    public partial class AgentService {
        static readonly string[] DocumentFinalTools={"create_document"};
        static readonly string[] PresentationFinalTools={"create_presentation","copy_presentation"};
        static readonly string[] DocumentEditTools={"replace_document_text"};
        static readonly string[] PresentationEditTools={"edit_presentation"};
        static readonly string[] AllCreateTools={"create_document","create_presentation","copy_presentation"};
        static readonly string[] AllEditTools={"replace_document_text","edit_presentation"};

        // Called from finish_task(status=completed) through AgentTaskEngine.DeliveryCheck. Empty string means
        // the host-verifiable delivery requirements are met; otherwise an actionable message names the single
        // failing item (final ID / actual value / requirement) so the model can repair only that item.
        internal string DeliveryProblem(AgentTaskState t){
            // t.status is still the pre-finish running/paused state here, so it is never gated on.
            if(t==null||t.options==null)return "";
            if(AgentVideoProjectTools.Target(t.options)!=""&&t.options.intent!="discuss"&&t.options.approvalPolicy!="read_only"
                &&!AgentDeliveryRules.Derive(t.options,t.adjustments).chatOnly){
                if(AgentVideoProjectTools.CandidateTool(t.options)!=null&&!t.calls.Any(c=>c.tool==AgentVideoProjectTools.Apply&&c.status=="done"&&EvidenceCurrentFor(c,t)))
                    return t.options.videoSubtitleGeneration ? "请先确认识别结果并将字幕写入当前视频工程。" : "请先确认译文并将字幕写入当前视频工程。";
                if(!String.IsNullOrEmpty(t.options.videoExportFormat)&&!t.calls.Any(c=>c.tool==AgentVideoProjectTools.Export&&c.status=="done"
                    &&ModuleContext.Text(c.result,"format")==t.options.videoExportFormat&&EvidenceCurrentFor(c,t)))
                    return "请先导出并核对所选的 "+t.options.videoExportFormat.ToUpperInvariant()+" 成品。";
            }
            if(t.options.businessVersion>=1)return BusinessDeliveryProblem(t);
            // Compatibility: a task journaled by a pre-0.12 host has no persisted requirement. Deriving one
            // now would suddenly block a resumed legacy task, so keep the old finish behavior.
            if(t.options.delivery==null)return "";
            AgentDeliveryRequirement requirement;
            try{requirement=AgentDeliveryRules.Derive(t.options,t.adjustments??Enumerable.Empty<string>());}
            catch{return "";}
            if(requirement==null)return "";
            if(requirement.requiresTargetedEdit&&AgentImageProjectTools.Target(t.options)!=""){
                return t.calls.Any(c=>c.tool==AgentImageProjectTools.Edit&&c.status=="done"&&EvidenceCurrentFor(c,t))
                    ?"":"当前海报工程还没有经过审批并保存的标题修改。";
            }
            if(requirement.requiresTargetedEdit&&AgentVideoProjectTools.Target(t.options)!=""){
                return t.calls.Any(c=>c.tool==AgentVideoProjectTools.ExpectedSave(t.options)&&c.status=="done"&&EvidenceCurrentFor(c,t))
                    ?"":"当前视频工程还没有经过审批并保存的字幕修改。";
            }
            string codeProblem=AgentCodeDelivery.Problem(normalLibrary,t);if(codeProblem.Length>0)return codeProblem;
            var operations=t.calls.Where(c=>!AgentCognition.IsControl(c.tool)).ToList();
            bool checkDoc=!requirement.chatOnly&&requirement.requiresDocumentArtifact;
            bool checkPres=!requirement.chatOnly&&requirement.requiresPresentationArtifact;
            bool checkEdit=!requirement.chatOnly&&requirement.requiresTargetedEdit&&t.options.workspaceVersion!=1;
            bool checkChat=requirement.chatOnly&&(requirement.minChars>0||requirement.maxChars>0);
            bool checkFull=requirement.requiresFullSourceCoverage&&requirement.requiredSourceIds.Count>0;
            if(!checkDoc&&!checkPres&&!checkEdit&&!checkChat&&!checkFull)return "";

            object docFacts=null,presFacts=null,editFacts=null,chatFacts=null,fullFacts=null;
            if(checkDoc){
                AgentCall final=FinalArtifact(t,DocumentFinalTools);
                string id=ResultId(final);
                Entry item=id==null?null:normalLibrary.Find(id);
                bool available=item!=null&&item.ownedDocument&&File.Exists(item.path);
                string bodyText=null,bodyError=null,readDetail="";bool readOk=false;
                if(available){
                    if(requirement.minChars>0||requirement.maxChars>0){
                        try{bodyText=normalLibrary.DocumentSource(id).text??"";}catch(Exception error){bodyError=error.Message;}
                    }
                    int after=ReadBackSequence(t,id,final.sequence,DocumentEditTools);
                    try{readOk=AgentReading.ReadBackSufficient(normalLibrary,t,id,after,8000,out readDetail);}catch(Exception error){readDetail=error.Message;}
                }
                docFacts=new{
                    finalId=final==null?null:id,itemName=item==null?"":item.name,itemExt=item==null?"":item.ext,available,
                    bodyText,bodyError,readBackOk=readOk,readBackDetail=readDetail,
                    oppositeCreated=operations.Any(c=>c.status=="done"&&Array.IndexOf(PresentationFinalTools,c.tool)>=0&&ResultId(c)!=null),
                    undoneOrFailed=operations.Any(c=>(c.status=="undone"||c.status=="failed")&&AgentJournal.ValidId(ResultId(c)))
                };
            }
            if(checkPres){
                AgentCall final=FinalArtifact(t,PresentationFinalTools);
                string id=ResultId(final);
                Entry item=id==null?null:normalLibrary.Find(id);
                bool available=item!=null&&item.ownedDocument&&File.Exists(item.path);
                int pages=0,total=0,coveredPages=0;bool pagesOk=false,deckOk=false,textOk=false;string deckDetail="";
                if(available){
                    pagesOk=TryDeckPages(item,out pages);
                    if(pagesOk){
                        int after=ReadBackSequence(t,id,final.sequence,PresentationEditTools);
                        try{deckOk=AgentReading.DeckCoverage(normalLibrary,t,id,after,out total,out coveredPages,out deckDetail);}catch(Exception error){deckDetail=error.Message;}
                        if(!deckOk){string textDetail="";try{textOk=AgentReading.ReadBackSufficient(normalLibrary,t,id,after,8000,out textDetail);}catch{}}
                    }
                }
                presFacts=new{
                    finalId=final==null?null:id,itemName=item==null?"":item.name,available,pagesOk,pages,
                    deckOk,deckTotal=total,deckCovered=coveredPages,deckDetail,textOk,
                    oppositeCreated=operations.Any(c=>c.status=="done"&&Array.IndexOf(DocumentFinalTools,c.tool)>=0&&ResultId(c)!=null),
                    undoneOrFailed=operations.Any(c=>(c.status=="undone"||c.status=="failed")&&AgentJournal.ValidId(ResultId(c)))
                };
            }
            if(checkEdit){
                AgentCall edit=LastCurrentEdit(t);
                string target=ResultId(edit);
                Entry item=target==null?null:normalLibrary.Find(target);
                bool deck=item!=null&&String.Equals(item.ext,"PPTX",StringComparison.OrdinalIgnoreCase);
                bool covered=false;string detail="";
                if(edit!=null){
                    try{
                        if(deck){int totalPages=0,coveredDeckPages=0;covered=AgentReading.DeckCoverage(normalLibrary,t,target,edit.sequence,out totalPages,out coveredDeckPages,out detail);}
                        else covered=AgentReading.ReadBackSufficient(normalLibrary,t,target,edit.sequence,8000,out detail);
                    }catch(Exception error){detail=error.Message;}
                }
                editFacts=new{hasEdit=edit!=null,targetId=target??"",targetName=item?.name,isDeck=deck,covered,detail};
            }
            if(checkChat){
                chatFacts=new{lastAssistantText=LastAssistantText(t),pendingFinishSummary=PendingFinishSummary(t)};
            }
            if(checkFull){
                string detail="",errorText=null;bool full=false;
                try{full=AgentReading.FullCoverage(normalLibrary,t,requirement.requiredSourceIds,out detail);}catch(Exception error){errorText=error.Message;}
                fullFacts=new{ok=full,detail,error=errorText};
            }
            return AgentResearchKernel.RunLocal<string>("legacy_delivery_problem",new{
                requirement=new{
                    requirement.chatOnly,requirement.requiresDocumentArtifact,requirement.requiresPresentationArtifact,
                    requiresTargetedEdit=checkEdit,requiresFullSourceCoverage=checkFull,
                    requirement.requiredFormat,requirement.requestedPages,requirement.minChars,requirement.maxChars,
                    lengthUnit=(int)requirement.lengthUnit
                },
                document=docFacts,presentation=presFacts,edit=editFacts,chat=chatFacts,fullCoverage=fullFacts
            });
        }

        AgentCall FinalArtifact(AgentTaskState t,string[] tools){
            return FinalArtifacts(t,tools).FirstOrDefault();
        }
        IEnumerable<AgentCall> FinalArtifacts(AgentTaskState t,string[] tools){
            var seen=new HashSet<string>(StringComparer.Ordinal);
            for(int n=t.calls.Count-1;n>=0;n--){
                AgentCall call=t.calls[n];
                if(call==null||call.status!="done"||Array.IndexOf(tools,call.tool)<0)continue;
                string id=ResultId(call);
                if(id==null||seen.Contains(id)||normalLibrary.OperationStatus(call.id)=="undone")continue;
                Entry item=normalLibrary.Find(id);
                if(item==null||!item.ownedDocument||!File.Exists(item.path))continue;
                if(!ArtifactOwnedByTask(t,id,call))continue;
                seen.Add(id);
                yield return call;
            }
        }
        static string ResultId(AgentCall call){
            if(call==null||call.result==null)return null;
            object value;
            if(!call.result.TryGetValue("id",out value))return null;
            string id=Convert.ToString(value);
            return AgentJournal.ValidId(id)?id:null;
        }
        // The read-back must be after the creation of the final artifact AND after its latest body edit.
        static int ReadBackSequence(AgentTaskState t,string id,int createSequence,string[] editTools){
            int after=createSequence;
            foreach(AgentCall call in t.calls){
                if(call==null||call.status!="done"||Array.IndexOf(editTools,call.tool)<0||call.sequence<=after)continue;
                if(!String.Equals(ResultId(call),id,StringComparison.Ordinal))continue;
                after=call.sequence;
            }
            return after;
        }
        static int Measure(string text,AgentDeliveryRequirement requirement){
            AgentMeasureUnit unit=requirement.lengthUnit;
            if(unit==AgentMeasureUnit.None)unit=AgentMeasureUnit.Hanzi;
            return AgentDeliveryRules.MeasuredLength(text,unit);
        }
        static string LastAssistantText(AgentTaskState t){
            AgentDialogue last=t.dialogue.LastOrDefault(d=>d!=null&&d.role=="agent"&&!d.meta&&!d.interrupted);
            return last==null?"":(last.text??"");
        }
        // The finish_task call normally exists in state.calls before execution (the engine proposes then reads
        // it); taking its summary lets a long final answer live in the finish payload.
        static string PendingFinishSummary(AgentTaskState t){
            for(int n=t.calls.Count-1;n>=0;n--){
                AgentCall call=t.calls[n];
                if(call==null||call.tool!="finish_task"||call.args==null)continue;
                object value;
                if(call.args.TryGetValue("summary",out value))return Convert.ToString(value)??"";
            }
            return "";
        }
        AgentCall LastCurrentEdit(AgentTaskState t){
            for(int n=t.calls.Count-1;n>=0;n--){
                AgentCall call=t.calls[n];
                if(call==null||call.status!="done"||Array.IndexOf(AllEditTools,call.tool)<0)continue;
                string id=ResultId(call);
                if(id==null||!normalLibrary.AgentHas(id))continue;
                bool current;
                try{current=EvidenceCurrentFor(call,t);}catch{current=false;}
                if(!current)continue;
                return call;
            }
            return null;
        }
        bool ArtifactOwnedByTask(AgentTaskState t,string id,AgentCall createCall){
            try{
                if(t.createdArtifactIds!=null&&t.createdArtifactIds.Contains(id))return true;
                foreach(Operation operation in normalLibrary.OperationList(0,512)){
                    if(operation==null||operation.createdItemId!=id)continue;
                    return operation.source=="agent:"+t.id&&operation.state=="applied";
                }
                Entry item=normalLibrary.Find(id);
                return item!=null&&createCall!=null&&!String.IsNullOrEmpty(item.agentOperationId)&&item.agentOperationId==createCall.id;
            }catch{return false;}
        }
        bool TryDeckPages(Entry deck,out int pages){
            pages=0;
            try{pages=PresentationFiles.Read(deck.path,false).slides.Count;return true;}
            catch{return false;}
        }
    }
}
