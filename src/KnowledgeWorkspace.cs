using System;
using System.IO;
using System.Linq;
using System.Text.RegularExpressions;
using System.Collections.Generic;

namespace kok {
    public class KnowledgeExcerpt { public string id,fileId,name,text; }
    public class KnowledgeCoverage { public string id,name; public int readChars,totalChars; public bool sampled; }
    public class KnowledgeContext {
        public string context,fingerprint,recipe,question,coverageText="";
        public int characters,outputTokens;
        public bool sampled;
        public List<string> ids=new List<string>(),skipped=new List<string>();
        public List<KnowledgeExcerpt> excerpts=new List<KnowledgeExcerpt>();
        public List<KnowledgeCoverage> coverage=new List<KnowledgeCoverage>();
        public List<ChatReference> references=new List<ChatReference>();
    }
    public partial class Library {
        public KnowledgeContext BuildKnowledgeContext(List<string> ids,string recipe,string question,int budget){
            RequireAiMode();
            if(!new[]{"connect","summarize","ask"}.Contains(recipe)||question==null||question.Length>1000||(recipe=="ask"&&String.IsNullOrWhiteSpace(question)))throw new InvalidDataException("请选择内置任务并填写有效问题。");
            if(ids==null||ids.Count<1||ids.Count>24||ids.Distinct().Count()!=ids.Count||ids.Any(id=>Find(id)==null)||!new[]{6000,14000,24000,48000,64000}.Contains(budget))throw new InvalidDataException("请选择 1 至 24 份范围内资料。");
            if(recipe=="connect"&&ids.Count<2)throw new InvalidDataException("至少选择两份资料。");
            var result=new KnowledgeContext{recipe=recipe,question=question,outputTokens=budget<=6000?900:budget<=14000?1400:budget<=24000?2000:budget<=48000?3000:4000};
            var terms=Regex.Matches(question.ToLowerInvariant(),@"[\p{L}\p{N}]{2,20}").Cast<Match>().Select(m=>m.Value).ToArray();
            lock(knowledgeGate){foreach(string id in ids.OrderBy(x=>x,StringComparer.Ordinal)){
                Entry item;lock(gate){var live=Find(id);if(live==null)throw new FileNotFoundException("资料已移除。");item=Json.Deserialize<Entry>(Json.Serialize(live));}
                int skipped=0;string body=ReadKnowledgeBody(item,ref skipped),notes=(item.notes??"")+"\n"+String.Join("\n",(item.annotations??new List<Annotation>()).Take(40).Select(a=>(a.text??"")+"\n"+(a.note??"")));
                if(notes.Length>6000)notes=notes.Substring(0,6000);string text=Regex.Replace((body+"\n"+notes).Replace("\r",""),@"[ \t]+"," ").Trim();
                if(String.IsNullOrWhiteSpace(text)){result.skipped.Add(id);continue;}
                var chunks=new List<string>();for(int offset=0;offset<Math.Min(120000,text.Length);offset+=700){string chunk=text.Substring(offset,Math.Min(700,text.Length-offset));if(!chunks.Contains(chunk))chunks.Add(chunk);}
                int allowance=Math.Min(4000,Math.Max(80,budget/ids.Count-120));var chosen=chunks.Select((chunk,n)=>new{chunk,n,score=terms.Sum(t=>chunk.IndexOf(t,StringComparison.OrdinalIgnoreCase)>=0?1:0)}).OrderByDescending(x=>x.score).ThenBy(x=>x.n).Take(Math.Max(1,allowance/700)).OrderBy(x=>x.n).Select(x=>x.chunk).ToArray();
                string excerpt=String.Join("\n…\n",chosen);if(excerpt.Length>allowance)excerpt=excerpt.Substring(0,allowance);result.sampled=result.sampled||skipped>0||excerpt.Length<text.Length;
                string source="S"+(result.references.Count+1),name=item.name.Length>80?item.name.Substring(0,80):item.name;
                int totalChars=text.Length,readChars=Math.Min(excerpt.Length,totalChars);result.coverage.Add(new KnowledgeCoverage{id=id,name=name,readChars=readChars,totalChars=totalChars,sampled=skipped>0||readChars<totalChars});
                result.ids.Add(id);result.excerpts.Add(new KnowledgeExcerpt{id=source,fileId=id,name=name,text=excerpt});result.references.Add(new ChatReference{id=source,fileId=id,label=name,excerpt=excerpt.Substring(0,Math.Min(280,excerpt.Length))});
            }}
            if(result.ids.Count<(recipe=="connect"?2:1))throw new InvalidDataException("范围内没有足够的可读正文或笔记。");
            result.context=String.Join("\n\n",result.excerpts.Select(e=>"["+e.id+"] ["+e.name+"]\n"+e.text));result.characters=result.context.Length;
            if(result.characters>budget)throw new InvalidDataException("提问或引用内容过长，请缩小范围。");
            result.coverageText=CoverageText(result,ids.Count);
            result.fingerprint=StudyHash(new{version=1,ids=ids.OrderBy(x=>x).ToArray(),recipe=recipe,question=question,budget=budget,context=result.context});return result;
        }
        static string CoverageText(KnowledgeContext context,int requested){
            var parts=new List<string>();int used=0;
            foreach(var row in context.coverage){
                string name=row.name??"";if(name.Length>28){int length=28;if(Char.IsHighSurrogate(name[length-1]))length--;name=name.Substring(0,length)+"…";}
                string part=row.sampled?name+" sampled "+row.readChars+"/"+row.totalChars+" chars":name+" full";
                if(used+part.Length+2>700){parts.Add("+"+(context.coverage.Count-parts.Count)+" more");break;}
                parts.Add(part);used+=part.Length+2;
            }
            return "Coverage: "+context.ids.Count+"/"+requested+" sources"+(parts.Count==0?"":"; "+String.Join(", ",parts))+".";
        }
    }
}
