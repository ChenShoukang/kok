using System;
using System.Linq;
using System.Collections.Generic;
using System.Threading.Tasks;
namespace kok {internal static class PresentationToolDefinitions {
 static object Integer(int min,int max){return new Dictionary<string,object>{{"type","integer"},{"minimum",min},{"maximum",max}};}
 static object Number(double min,double max){return new Dictionary<string,object>{{"type","number"},{"minimum",min},{"maximum",max}};}
 internal static object Slide(bool linkCharts=false){
  var table=CapabilitySchema.Obj(AgentRules.Props(
   "headers",AgentRules.Arr("2-6 concise column headers",6,AgentRules.Str("Column header",40)),
   "rows",AgentRules.Arr("1-8 data rows",8,AgentRules.Arr("Row cells matching headers",6,AgentRules.Str("Cell text",120)))
  ),new[]{"headers","rows"});
  var chartItem=CapabilitySchema.Obj(AgentRules.Props(
   "label",AgentRules.Str("Category label",48),
   "value",Number(-1e12,1e12),
   "note",AgentRules.Str("Optional formatted label or short note",40)
  ),new[]{"label","value"});
  var chart=CapabilitySchema.Obj(AgentRules.Props(
   "kind",AgentRules.Str("hbar (horizontal bars, default) or bar (vertical columns)",10,new[]{"hbar","bar"}),
   "unit",AgentRules.Str("Optional unit suffix such as %, 万元, 小时",16),
   "items",AgentRules.Arr("2-8 numeric data bars",8,chartItem)
  ),new[]{"items"});
  var properties=AgentRules.Props(
   "title",AgentRules.Str("Action-oriented slide headline; keep crisp",120),
   "kicker",AgentRules.Str("Optional short chapter/eyebrow tag such as 01 · 背景 or Q3 复盘",48),
   "subtitle",AgentRules.Str("Optional one-line executive takeaway or deck subtitle",180),
   "bullets",AgentRules.Arr("Concise content points (2-6 per page). Supports '小标题：详细说明' for automatic card heading+body split; metrics uses '数值 | 指标名 | 可选趋势说明'.",8,AgentRules.Str("Content line",240)),
   "headers",AgentRules.Arr("Optional 2 column titles for two_columns or comparison layouts",4,AgentRules.Str("Column header",48)),
   "table",table,
   "chart",chart,
   "source",AgentRules.Str("Optional bottom-left source citation or footnote",160),
   "layout",AgentRules.Str("Editable commercial composition",20,new[]{"cover","agenda","section","content","two_columns","comparison","process","timeline","cards","metrics","table","chart","quote","summary"}),
   "notes",AgentRules.Str("Speaker notes and detailed source citations",4000)
  );
  if(linkCharts)properties["sheet_chart"]=SpreadsheetLinkActions.ChartSchema();
  return CapabilitySchema.Obj(properties,new[]{"title"});
 }
 internal static AgentToolSpec[] Tools(){
  var theme=AgentRules.Str("editorial: warm magazine (default); slate: Swiss monochrome executive; paper: crisp consulting blue; ocean: corporate navy; midnight: keynote dark; violet: studio lilac. Used for new/replaced slides only",20,new[]{"editorial","slate","paper","ocean","midnight","violet"});
  var edit=CapabilitySchema.Obj(AgentRules.Props("action",AgentRules.Str("Applied sequentially; page numbers refer to the deck after earlier edits",20,new[]{"text","notes","replace_slide","insert_slide","delete_slide","move_slide","bounds","font_size"}),"page",Integer(0,100),"shape_id",AgentRules.Str("Exact shape ID returned by read_presentation; text action only",100),"x",Number(-60,60),"y",Number(-60,60),"w",Number(.05,60),"h",Number(.05,60),"font_size",Number(6,160),"old_text",AgentRules.Str("Exact unique text fragment in this shape; text action only",6000),"new_text",AgentRules.Str("Replacement text, or complete notes; empty allowed",6000),"slide",Slide(),"to",Integer(1,100)),new[]{"action","page"});
  return new[]{
   AgentArtifactReview.PresentationTool(),
   PresentationRenderer.Tool(),
   new AgentToolSpec{Requires=Need.NormalLibrary,CapabilityId="presentations.newPresentation",Name="create_presentation",Title="新建演示文稿",Write=true,Signature="create_presentation{title,theme?,slides:[{title,layout?,bullets?,chart?,sheet_chart?:{id,sheet,range,type},subtitle?,source?,notes?}](<=20)}",Description="Propose a real editable PPTX. For a workbook-linked native chart, read_spreadsheet first, then put sheet_chart:{id,sheet,range,type:column|line|pie} on a dedicated slide. Include the header row and first column of labels. This slide accepts a title, subtitle and notes. For live text, use {{sheet:itemId!SheetName!A1}} within slide text. Other slides support structured tables, KPI cards, timelines and ordinary editable bar shapes. The host previews linked values before approval.",Properties=AgentRules.Props("title",AgentRules.Str("Presentation title",100),"theme",theme,"slides",AgentRules.Arr("1-20 slides in requested order",20,Slide(true))),Required=new[]{"title","slides"},Validate=Validate},
   new AgentToolSpec{Requires=Need.NormalLibrary,CapabilityId="presentations.readPresentation",Name="read_presentation",Title="读取幻灯片",Write=false,Signature="read_presentation{id,start_page?,max_pages?}",Description="Read exact slide text, native shape IDs, notes and geometry before editing. Bounded 1-based pages (default first 4); follow next_page. Image data is omitted. Does not render unsupported charts or animations.",Properties=AgentRules.Props("id",AgentRules.Id,"start_page",Integer(1,100),"max_pages",Integer(1,8)),Required=new[]{"id"},Validate=Validate,Read=(lib,state,call,token)=>{token.ThrowIfCancellationRequested();return Task.FromResult(lib.ReadAgentPresentation(call));}},
   new AgentToolSpec{Requires=Need.NormalLibrary,CapabilityId="presentations.newPresentation",Name="copy_presentation",Title="复制演示文稿",Write=true,Signature="copy_presentation{id,name}",Description="PROPOSE a kok-managed copy of an imported or existing PPTX. Preserves its original package. To edit imported originals, copy first and use the returned ID; never overwrite an imported original.",Properties=AgentRules.Props("id",AgentRules.Id,"name",AgentRules.Str("New deck name",100)),Required=new[]{"id","name"},Validate=Validate,Execute=(lib,state,call,token)=>lib.CopyAgentPresentation(state,call,token)},
   new AgentToolSpec{Requires=Need.NormalLibrary,CapabilityId="presentations.savePresentation",Name="edit_presentation",Title="修改演示文稿",Write=true,Signature="edit_presentation{id,theme?,edits:[{action:text|notes|bounds|font_size|replace_slide|insert_slide|delete_slide|move_slide,page,shape_id?,old_text?,new_text?,slide?,to?,x?,y?,w?,h?,font_size?}](<=12)}",Description="PROPOSE targeted edits to an existing managed PPTX. Read first. text replaces one unique fragment in one exact native shape and retains other runs; notes replaces speaker notes. bounds changes the exact shape rectangle in inches (x,y,w,h); font_size changes text size in points. Use inspect_presentation and repair only affected objects/pages, then inspect the saved version again. replace_slide redesigns only that page. insert_slide inserts AFTER page (0 before first); move_slide moves page to final to position. Operations run sequentially. Untouched parts are preserved. User approval required, conflicts rejected, undo available. Use copy_presentation first for imported originals.",Properties=AgentRules.Props("id",AgentRules.Id,"theme",theme,"edits",AgentRules.Arr("1-12 sequential edits",12,edit)),Required=new[]{"id","edits"},Validate=Validate}
  };
 }
 static void RequireText(Dictionary<string,object> row,string key,bool empty=false){object value;if(!row.TryGetValue(key,out value)||!(value is string)||!empty&&String.IsNullOrWhiteSpace((string)value))throw new FormatException("missing "+key);if(((string)value).Any(c=>Char.IsControl(c)&&c!='\n'&&c!='\r'&&c!='\t'))throw new FormatException("invalid "+key);}
 internal static void Validate(AgentAction action,Func<string,bool> exists){
  var spec=Tools().First(t=>t.Name==action.tool);try{CapabilitySchema.Check(CapabilitySchema.Obj(spec.Properties,spec.Required),Library.Json.Deserialize<Dictionary<string,object>>(Library.Json.Serialize(action.args)));}catch{throw new FormatException("Invalid presentation tool arguments");}
  if(action.tool!="create_presentation"){string id=Convert.ToString(action.args["id"]);if(!AgentJournal.ValidId(id)||!exists(id))throw new FormatException("unknown or out-of-scope file ID");}
  if(action.tool=="create_presentation"){RequireText(action.args,"title");var rows=AgentTaskState.Get<List<Dictionary<string,object>>>(action.args,"slides");if(rows.Count<1)throw new FormatException("slides must contain 1-20 slides");int page=0;foreach(var row in rows){RequireText(row,"title");var linked=AgentTaskState.Get<Dictionary<string,object>>(row,"sheet_chart");if(linked!=null){string id=ModuleContext.Text(linked,"id");if(!AgentJournal.ValidId(id)||!exists(id))throw new FormatException("unknown or out-of-scope spreadsheet ID");if(row.ContainsKey("chart")||row.ContainsKey("table")||(AgentTaskState.Get<List<string>>(row,"bullets")??new List<string>()).Count>0)throw new FormatException("Use a dedicated slide for the linked native chart.");}AgentSlideDesign.Slide(row,++page,action.args.ContainsKey("theme")?Convert.ToString(action.args["theme"]):"editorial");}}
  if(action.tool=="copy_presentation")RequireText(action.args,"name");
  if(action.tool!="edit_presentation")return;var edits=AgentTaskState.Get<List<Dictionary<string,object>>>(action.args,"edits");if(edits.Count<1)throw new FormatException("edits must contain 1-12 changes");
  foreach(var edit in edits){string kind=Convert.ToString(edit["action"]);if(kind!="insert_slide"&&Convert.ToInt32(edit["page"])<1)throw new FormatException("page is 1-based");if(kind=="bounds"||kind=="font_size"){RequireText(edit,"shape_id");foreach(string key in kind=="bounds"?new[]{"x","y","w","h"}:new[]{"font_size"})if(!edit.ContainsKey(key))throw new FormatException("missing "+key);}else if(kind=="text"){RequireText(edit,"shape_id");RequireText(edit,"old_text");RequireText(edit,"new_text",true);if(Convert.ToString(edit["old_text"])==Convert.ToString(edit["new_text"]))throw new FormatException("text is unchanged");}else if(kind=="notes")RequireText(edit,"new_text",true);else if(kind=="replace_slide"||kind=="insert_slide"){if(!edit.ContainsKey("slide"))throw new FormatException("missing slide");RequireText(AgentTaskState.Get<Dictionary<string,object>>(edit,"slide"),"title");}else if(kind=="move_slide"&&!edit.ContainsKey("to"))throw new FormatException("missing to");}
 }
}}
