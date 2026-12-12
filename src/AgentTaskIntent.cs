using System;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;
using System.Collections.Generic;

namespace kok {
    // Measurement unit of a requested length bound (v0.12.2 C-A / review #9). "字符" and "汉字" must never be
    // conflated: an all-English document of 149 characters is not 149 Chinese characters.
    // Public because AgentDeliveryRequirement (public, persisted in the task journal) exposes a lengthUnit field.
    public enum AgentMeasureUnit { None=0, Hanzi=1, Characters=2, Words=3 }

    // Single-message diagnostics for pre-v0.17 integrations.
    internal sealed class AgentRequirementSegment {
        public int? Pages;
        public bool Presentation,NegatesPresentation,Edit,CancelEdit,CancelLength;
    }

    // The CURRENT effective task contract: goal + every adjustment applied in user-message order. Tool
    // availability, prompts, source scope and delivery acceptance all read this one state (review #1-#4, #6).
    internal sealed class AgentTaskContract {
        public bool RequiresDocument,RequiresPresentation;
        public string RequiredDocumentFormat="";
        public int RequestedPages;                  // 0 = unspecified
        public int MinLength,MaxLength;public AgentMeasureUnit LengthUnit;
        public bool RequiresTargetedEdit;public string EditVersionHint="";
        public bool RequiresFullSourceCoverage;
        public List<string> RequiredSourceIds=new List<string>();
        public List<string> RequiredSections=new List<string>();
        public List<string> ForbiddenArtifacts=new List<string>();
        public bool ChatOnly;
        public int RequiredCount=1;
        public bool? CodeVerification;
        public string Purpose="",Audience="";
    }

    internal static class AgentTaskIntent {
        const RegexOptions Opt=RegexOptions.IgnoreCase|RegexOptions.CultureInvariant;

        // ---- shared pattern fragments -----------------------------------------------------------
        // English tokens use ASCII-adjacency assertions instead of \b: .NET treats CJK characters as word
        // characters, so \bppt\b fails in "制作8页PPT。"
        const string PresToken="(?:(?<![A-Za-z])pptx?(?![A-Za-z])|(?<![A-Za-z])powerpoint(?![A-Za-z])|power\\s*point|(?<![A-Za-z])presentations?(?![A-Za-z])|(?<![A-Za-z])slides?(?![A-Za-z])|幻灯片|演示文稿|演示稿|课件|演示)";
        static readonly Regex NegatedClause=new Regex(
            @"(?:不要|请勿|无需|无须|不必|不得|禁止|不再|避免|勿|不用|不需要|不做|不创建|不新建|不生成|不保存|不写|不加|不改|不删|别(?=[做创写用生保改加删重忘弄动提再出换描])"+
            @"|\bdo\s+not\b|\bdoes\s+not\b|\bdon['’]t\b|\bnever\b|\bwithout\b|\bno\s+need\s+to\b)"+
            @"[^。！？；;，,\.\r\n]*?(?=而是|但是|但要|instead|\bbut\b|\bhowever\b|[。！？；;，,\.\r\n]|$)",
            Opt|RegexOptions.Compiled);
        static readonly Regex PresentationNoun=new Regex("(?<![A-Za-z])pptx?(?![A-Za-z])|(?<![A-Za-z])powerpoint(?![A-Za-z])|power\\s*point|(?<![A-Za-z])presentations?(?![A-Za-z])|(?<![A-Za-z])slides?(?![A-Za-z])|幻灯|演示文稿|演示稿|课件|演示",Opt|RegexOptions.Compiled);
        static readonly Regex ChatCue=new Regex(
            @"(?:聊天|对话|会话)(?:里|中|内)?(?:直接)?(?:回复|回答|说明|给出|告诉|发)|直接(?:在)?(?:聊天|对话|会话)|(?:仅|只)(?:在)?(?:聊天|对话|会话)|(?:仅|只)回复|直接回复|回复即可|(?:reply|answer|respond)\s+(?:only\s+)?in\s+(?:the\s+)?(?:chat|conversation)|chat[- ]only|just\s+(?:reply|answer)|reply\s+directly|answer\s+directly",Opt|RegexOptions.Compiled);
        static readonly Regex NoFileCue=new Regex(
            @"(?:不要|不用|不需要|无需|无须|不必|别|勿)(?:再)?(?:创建|新建|生成|保存|输出|写|导出|做)(?:为|成|到)?(?:任何|一个|一份)?(?:新)?(?:的)?(?:文件|文档|报告|成果|成品)|(?:do\s+not|don['’]t|never|without|no\s+need\s+to)\s+(?:create|save|write|export|produce)\s+(?:a\s+|an\s+|any\s+)?(?:new\s+)?(?:file|document|report|artifact)|不需要(?:任何)?文件|不用文件|(?:no|without)\s+(?:new\s+)?(?:file|document|artifact)",Opt|RegexOptions.Compiled);
        static readonly Regex ChatWriteCue=new Regex(
            @"修改|改成|改为|替换|修订|编辑|改写|重写|润色|排版|删除|插入|创建|新建|保存|另存|导出|写入|更新|\breplace\b|\brevise\b|\bedit\b|\brewrite\b|\bremove\b|\bdelete\b|\binsert\b|\bupdate\b|\bcreate\b|\bsave\b|\bexport\b",Opt|RegexOptions.Compiled);
        static readonly Regex ArtifactCreateCue=new Regex(
            @"创建|新建|生成|制作|保存|导出|写|整理|汇总|输出|create|make|build|generate|save|export|write|draft|compose|produce",Opt|RegexOptions.Compiled);
        static readonly Regex NegatedPresentation=new Regex(
            @"(?:不要|不用|不需要|无需|无须|不必|别|勿)(?:再)?(?:做|创建|新建|生成|制作|写|输出|整理|转|导出|弄|搞)(?:任何|一个|一份)?(?:新|另一|其他|别的)?(?:的)?[^。！？；;，,\.\r\n]{0,12}?"+PresToken+
            @"|(?:do\s+not|don['’]t|never)\s+(?:make|create|build|generate|write|produce|do)\s+(?:a\s+|an\s+|any\s+)?(?:new\s+)?(?:(?<![A-Za-z])pptx?(?![A-Za-z])|(?<![A-Za-z])presentations?(?![A-Za-z])|(?<![A-Za-z])slides?(?![A-Za-z])|deck)"+
            @"|without\s+(?:creat(?:e|ing)|mak(?:e|ing)|build(?:ing)?|generat(?:e|ing)|writ(?:e|ing)|produc(?:e|ing)|do(?:ing)?)\s+(?:a\s+|an\s+|any\s+)?(?:new\s+)?(?:(?<![A-Za-z])pptx?(?![A-Za-z])|(?<![A-Za-z])presentations?(?![A-Za-z])|(?<![A-Za-z])slides?(?![A-Za-z])|deck)",Opt|RegexOptions.Compiled);
        static readonly Regex CancelEditMarker=new Regex(
            @"先不要修改|先别修改|先不要改|先别改|暂时不要修改|暂时别改|暂不修改|暂缓修改|不要修改|别修改|不用修改|无需修改|不需要修改|不要改动|不用改|不改了|不要编辑|不用编辑|先不编辑|先分析|只分析|仅分析|只做分析|只要分析|只阅读|只读不写|分析即可|先不要动|先别动|暂时不要动",Opt|RegexOptions.Compiled);
        static readonly Regex LengthCancel=new Regex(
            @"取消.{0,6}(?:字数|长度)|不限(?:制)?(?:字数|长度)|字数不限|长度不限|长度随意|不要(?:限制)?(?:字数|长度)|不需要(?:字数|长度)(?:限制|要求)?|不限制(?:字数|长度)|无字数要求|无长度要求|字数随意|篇幅随意|长度不限",Opt|RegexOptions.Compiled);
        static readonly Regex SourceExclusive=new Regex(@"(?<![A-Za-z])(?:只|仅|唯独|惟独|only|solely|exclusively)(?![A-Za-z])",Opt|RegexOptions.Compiled);
        static readonly Regex SourceAll=new Regex(
            @"全部|所有|全部资料|所有来源|改为全部|使用全部|all\s+(?:the\s+)?(?:sources?|documents?|files?|materials?)|every\s+(?:source|document|file)",Opt|RegexOptions.Compiled);
        static readonly Regex OrdinalSource=new Regex(@"第\s*([0-9]{1,2}|[一二三四五六七八九十两]{1,3})\s*(?:份|个|篇|条|项|本|册|套)");
        static readonly Regex EnglishOrdinalSource=new Regex(@"\bthe\s+([a-z]+(?:[- ][a-z]+)?)\s+(?:source|document|file|material|report|one)\b",Opt);
        static readonly Regex EnglishNumericSource=new Regex(@"\b(?:the\s+)?([0-9]{1,2})(?:st|nd|rd|th)\s+(?:source|document|file|material|report|one)\b",Opt);
        static readonly Regex PageCountPattern=new Regex(
            @"(?<!\d)(\d{1,3})\s*(?:页|张|片)|(?:pages?|slides?)\s*[:：=]?\s*(\d{1,3})|(\d{1,3})\s*(?:pages?|slides?)|([一二三四五六七八九十两]{1,3})\s*(?:页|张|片)",Opt|RegexOptions.Compiled);
        static readonly Regex FormatWord=new Regex(@"(?<![A-Za-z])(?:docx|word)(?![A-Za-z])|word\s*文档|文档\s*(?:格式\s*)?(?:为|是)?\s*word|WORD\s*格式",Opt|RegexOptions.Compiled);
        static readonly Regex FormatMarkdown=new Regex(@"(?<![A-Za-z])(?:markdown|md)(?![A-Za-z])|markdown\s*格式",Opt|RegexOptions.Compiled);
        static readonly Regex FormatTxt=new Regex(@"(?<![A-Za-z])txt(?![A-Za-z])|纯文本|plain\s*text",Opt|RegexOptions.Compiled);

        // Length bounds. A bound is only created by an explicit range/min/max phrase (a bare "300字" target is
        // not treated as a hard bound), which keeps the acceptance layer from rejecting reasonable drafts.
        static readonly Regex LengthRange=new Regex(@"(\d{1,6})\s*(?:-|–|—|~|～|到|至)\s*(\d{1,6})\s*(?:个)?\s*(字符|汉字|单词|chars?|characters?|words?|字)",Opt|RegexOptions.Compiled);
        static readonly Regex LengthMin=new Regex(
            @"(?:(?:不少于|不低于|至少|最少|不小于)\s*(\d{1,6})\s*(?:个)?\s*(字符|汉字|单词|chars?|characters?|words?|字))|(?:(\d{1,6})\s*(?:个)?\s*(字符|汉字|单词|chars?|characters?|words?|字)\s*(?:以上|起))",Opt|RegexOptions.Compiled);
        static readonly Regex LengthMax=new Regex(
            @"(?:(?:不超过|不得超过|不能超过|不要超过|不多于|至多|最多|(?<!不)少于|(?<!不)不足)\s*(\d{1,6})\s*(?:个)?\s*(字符|汉字|单词|chars?|characters?|words?|字))|(?:(\d{1,6})\s*(?:个)?\s*(字符|汉字|单词|chars?|characters?|words?|字)\s*(?:以内|以下|之内))",Opt|RegexOptions.Compiled);

        // ---- old API kept for compatibility (single message / single call) --------------------------------

        // Remove negated clauses from a request: what remains is the set of requested actions.
        internal static string Actions(string text){
            if(String.IsNullOrWhiteSpace(text))return "";
            try{return NegatedClause.Replace(text," ");}catch{return text;}
        }

        // Goal plus every adjustment's positive actions, newline separated (prompts/tool categories).
        internal static string Combined(string goal,IEnumerable<string> adjustments){
            var builder=new StringBuilder(goal??"");
            if(adjustments!=null)foreach(string item in adjustments){
                if(String.IsNullOrWhiteSpace(item))continue;
                builder.Append('\n').Append(Actions(item));
            }
            return builder.ToString();
        }

        internal static bool IsPresentation(string text){
            if(String.IsNullOrWhiteSpace(text))return false;
            try{return PresentationNoun.IsMatch(Actions(text));}catch{return false;}
        }

        // True only when one message is a chat answer that must not create/edit a library file.
        internal static bool ChatOnly(string text){
            if(String.IsNullOrWhiteSpace(text))return false;
            try{
                bool chat=ChatCue.IsMatch(text),noFile=NoFileCue.IsMatch(text);
                if(!chat&&!noFile)return false;
                string actions=Actions(text);
                bool write=ChatWriteCue.IsMatch(actions);
                if(chat&&noFile)return true;
                if(chat)return !write;
                return !write&&!ArtifactCreateCue.IsMatch(actions);
            }catch{return false;}
        }

        // A requested "N pages" deliverable count. Source positions are removed first; within one message the
        // LAST page revision wins ("制作8页PPT，改为5页PPT" -> 5, review #2).
        internal static int RequestedPages(string text){
            if(String.IsNullOrWhiteSpace(text))return 0;
            try{
                string value=StripSourcePositions(Actions(text));
                Match last=null;
                foreach(Match match in PageCountPattern.Matches(value))last=match;
                if(last==null)return 0;
                if(last.Groups[1].Success)return ClampPages(Int32.Parse(last.Groups[1].Value));
                if(last.Groups[2].Success)return ClampPages(Int32.Parse(last.Groups[2].Value));
                if(last.Groups[3].Success)return ClampPages(Int32.Parse(last.Groups[3].Value));
                return ClampPages(ChineseNumber(last.Groups[4].Value));
            }catch{return 0;}
        }
        static string StripSourcePositions(string text){
            string value=Regex.Replace(text,@"第\s*(?:[0-9]{1,3}|[一二三四五六七八九十两]{1,3})\s*(?:页|张|片)"," ",Opt);
            value=Regex.Replace(value,@"(?:阅读|读取|查看|参考|翻到|读到|看|读|read|see|view|open)\s*(?:到|至)?\s*(?:\d{1,3}|[一二三四五六七八九十两]{1,3})\s*(?:页|张|片|pages?)"," ",Opt);
            value=Regex.Replace(value,@"(?:页|张|片)\s*(?:的)?\s*(?:材料|资料|文档|原文|文件|内容)"," ",Opt);
            return value;
        }
        static int ClampPages(int value){return value<1?0:Math.Min(100,value);}
        internal static int ChineseNumber(string value){
            if(String.IsNullOrEmpty(value))return 0;
            int ten=value.IndexOf('十');
            if(ten>=0){
                string high=ten>0?value.Substring(0,ten):"",low=ten+1<value.Length?value.Substring(ten+1):"";
                return (high==""?1:ChineseDigit(high))*10+(low==""?0:ChineseDigit(low));
            }
            return ChineseDigit(value);
        }
        static int ChineseDigit(string value){
            const string digits="零一二三四五六七八九";
            if(String.IsNullOrEmpty(value)||value.Length!=1)return 0;
            return value=="两"?2:digits.IndexOf(value[0]);
        }

        // Single-message source narrowing: ONLY an explicit exclusive marker (只/仅/only...) plus a resolvable
        // 资料 ordinal narrows the set (review #4). "重点/优先/着重 + 第二份" keeps every source.
        internal static List<string> ReferencedSourceIds(List<string> allowed,string text){
            var sources=(allowed??new List<string>()).Where(id=>!String.IsNullOrEmpty(id)).Distinct(StringComparer.Ordinal).ToList();
            if(sources.Count==0||String.IsNullOrWhiteSpace(text))return sources;
            try{
                var keys=OrdinalSourceKeys(text);
                if(keys.Count==0||!SourceExclusive.IsMatch(text))return sources;
                var result=new List<string>();
                foreach(int index in keys)if(index>=1&&index<=sources.Count&&!result.Contains(sources[index-1]))result.Add(sources[index-1]);
                return result.Count==0?sources:result;
            }catch{return sources;}
        }
        static List<int> OrdinalSourceKeys(string text){
            var keys=new List<int>();
            foreach(Match match in OrdinalSource.Matches(text)){int index=OrdinalNumber(match.Groups[1].Value);if(index>0&&!keys.Contains(index))keys.Add(index);}
            foreach(Match match in EnglishOrdinalSource.Matches(text)){int index=EnglishOrdinal(match.Groups[1].Value);if(index>0&&!keys.Contains(index))keys.Add(index);}
            foreach(Match match in EnglishNumericSource.Matches(text)){int index=Int32.Parse(match.Groups[1].Value);if(index>0&&!keys.Contains(index))keys.Add(index);}
            return keys;
        }
        static int OrdinalNumber(string value){
            if(String.IsNullOrEmpty(value))return 0;
            if(Char.IsDigit(value[0]))return Int32.TryParse(value,out int number)?number:0;
            return ChineseNumber(value);
        }
        static int EnglishOrdinal(string value){
            switch((value??"").Trim().ToLowerInvariant()){
                case "first":case "one":return 1;case "second":case "two":return 2;case "third":case "three":return 3;
                case "fourth":case "four":return 4;case "fifth":case "five":return 5;case "sixth":case "six":return 6;
                case "seventh":case "seven":return 7;case "eighth":case "eight":return 8;case "ninth":case "nine":return 9;
                case "tenth":case "ten":return 10;case "eleventh":case "eleven":return 11;case "twelfth":case "twelve":return 12;
                case "thirteenth":case "thirteen":return 13;case "fourteenth":case "fourteen":return 14;case "fifteenth":case "fifteen":return 15;
                case "sixteenth":case "sixteen":return 16;case "seventeenth":case "seventeen":return 17;case "eighteenth":case "eighteen":return 18;
                case "nineteenth":case "nineteen":return 19;case "twentieth":case "twenty":return 20;case "twenty-first":case "twenty first":return 21;
                case "twenty-second":case "twenty second":return 22;case "twenty-third":case "twenty third":return 23;case "twenty-fourth":case "twenty fourth":return 24;
                default:return 0;
            }
        }

        // Measurable body-length bounds of one message; the LAST explicit length phrase wins. A cancel phrase
        // ("取消字数限制/不限字数") yields (0,0). A bare "300字" target is not treated as a hard bound.
        internal static void RequestedLength(string text,out int minChars,out int maxChars){
            minChars=0;maxChars=0;
            LengthEvent ev=LastLengthEvent(text);
            if(ev==null||ev.Cancel)return;
            minChars=ev.Min;maxChars=ev.Max;
        }
        // Measurement unit attached to the last length requirement of one message (None when cancelled/absent).
        internal static AgentMeasureUnit RequestedLengthUnit(string text){
            LengthEvent ev=LastLengthEvent(text);
            return ev==null||ev.Cancel?AgentMeasureUnit.None:ev.Unit;
        }
        sealed class LengthEvent {public int Index;public bool Cancel;public int Min,Max;public AgentMeasureUnit Unit;}
        static LengthEvent LastLengthEvent(string text){
            if(String.IsNullOrWhiteSpace(text))return null;
            LengthEvent last=null;
            try{
                foreach(Match match in LengthCancel.Matches(text))last=Newer(last,new LengthEvent{Index=match.Index,Cancel=true});
                foreach(Match match in LengthRange.Matches(text)){
                    int min=Positive(match.Groups[1].Value),max=Positive(match.Groups[2].Value);
                    if(min>max){int swap=min;min=max;max=swap;}
                    if(min<=0)continue;
                    last=Newer(last,new LengthEvent{Index=match.Index,Min=min,Max=max,Unit=UnitOf(match.Groups[3].Value)});
                }
                foreach(Match match in LengthMin.Matches(text)){
                    string number=match.Groups[1].Success?match.Groups[1].Value:match.Groups[3].Value;
                    string unit=match.Groups[2].Success?match.Groups[2].Value:match.Groups[4].Value;
                    int min=Positive(number);if(min<=0)continue;
                    last=Newer(last,new LengthEvent{Index=match.Index,Min=min,Max=0,Unit=UnitOf(unit)});
                }
                foreach(Match match in LengthMax.Matches(text)){
                    string number=match.Groups[1].Success?match.Groups[1].Value:match.Groups[3].Value;
                    string unit=match.Groups[2].Success?match.Groups[2].Value:match.Groups[4].Value;
                    int max=Positive(number);if(max<=0)continue;
                    last=Newer(last,new LengthEvent{Index=match.Index,Min=0,Max=max,Unit=UnitOf(unit)});
                }
            }catch{}
            return last;
        }
        static LengthEvent Newer(LengthEvent current,LengthEvent candidate){return current==null||candidate.Index>=current.Index?candidate:current;}
        static int Positive(string value){
            if(!Int32.TryParse(value,out int number))return 0;
            return number<1?0:Math.Min(1000000,number);
        }
        static AgentMeasureUnit UnitOf(string unit){
            if(String.IsNullOrWhiteSpace(unit))return AgentMeasureUnit.None;
            string value=unit.Trim().ToLowerInvariant();
            if(value.Contains("字符")||value.StartsWith("char"))return AgentMeasureUnit.Characters;
            if(value.Contains("单词")||value.StartsWith("word"))return AgentMeasureUnit.Words;
            if(value.Contains("汉字")||value=="字")return AgentMeasureUnit.Hanzi;
            return AgentMeasureUnit.None;
        }

        // Explicit document format requested by one message, last mention wins: "" / "MD" / "DOCX" / "TXT".
        internal static string RequestedFormat(string text){
            if(String.IsNullOrWhiteSpace(text))return "";
            try{
                string actions=Actions(text);
                int index=-1;string format="";
                var word=LastMatch(FormatWord,actions);if(word!=null&&word.Index>index){index=word.Index;format="DOCX";}
                var markdown=LastMatch(FormatMarkdown,actions);if(markdown!=null&&markdown.Index>index){index=markdown.Index;format="MD";}
                var txt=LastMatch(FormatTxt,actions);if(txt!=null&&txt.Index>index){index=txt.Index;format="TXT";}
                return format;
            }catch{return "";}
        }
        static Match LastMatch(Regex pattern,string text){Match last=null;foreach(Match match in pattern.Matches(text))last=match;return last;}

        // Host workflow selection: a positive presentation request uses the "slides" workflow.
        internal static string NormalizedWorkflow(string goal){
            try{return IsPresentation(goal)?"slides":"";}catch{return "";}
        }

        internal static AgentRequirementSegment ParseSegment(string text){
            var raw=text??"";
            var contract=Current(new AgentTaskOptions{goal=raw});
            return new AgentRequirementSegment{
                Pages=contract.RequestedPages>0?(int?)contract.RequestedPages:null,
                Presentation=contract.RequiresPresentation,NegatesPresentation=NegatedPresentation.IsMatch(raw),
                Edit=contract.RequiresTargetedEdit,CancelEdit=CancelEditMarker.IsMatch(raw)&&!contract.RequiresTargetedEdit,
                CancelLength=LastLengthEvent(raw)?.Cancel==true
            };
        }

        // Reuse the same TypeScript contract reducer for older journals. Keep legacy
        // positional references and explicit bounds without granting tools or new scope.
        internal static AgentTaskContract Current(AgentTaskOptions o,IEnumerable<string> adjustments=null){
            if(o==null)return new AgentTaskContract();
            if(o.businessVersion>=1)return AgentBusinessCore.Plan(o,adjustments).contract;
            var allowed=(o.allowed??new List<string>()).Where(id=>!String.IsNullOrEmpty(id)).Distinct().ToList();
            var updates=(adjustments??Enumerable.Empty<string>()).Where(s=>!String.IsNullOrWhiteSpace(s)).ToArray();
            var input=new{goal=o.goal??"",adjustments=updates,allowed,
                scope=new{mode=allowed.Count>0?"selected":"all"},
                legacy=new[]{o.goal??""}.Concat(updates).Select(text=>{
                    var length=LastLengthEvent(text);
                    var ids=ReferencedSourceIds(allowed,text);
                    return new{format=RequestedFormat(text),sources=ids.Count<allowed.Count||SourceAll.IsMatch(text)?ids:null,
                        length=length==null?null:new{min=length.Min,max=length.Max,unit=(int)length.Unit}};
                }).ToArray()};
            var key=Library.Json.Serialize(input);
            lock(o){
                if(o.legacyContractKey==key&&o.legacyContract!=null)return o.legacyContract;
                var contract=AgentBusinessCore.Invoke<AgentTaskContract>("legacy_contract",input);
                contract.RequiredSourceIds=contract.RequiredSourceIds.Where(allowed.Contains).Distinct().ToList();
                o.legacyContractKey=key;
                return o.legacyContract=contract;
            }
        }
    }
}
