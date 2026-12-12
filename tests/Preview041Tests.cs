using System;
using System.IO;
using System.Linq;
using System.Text;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using kok;

static class Preview041Tests {
    [DllImport("shell32.dll",SetLastError=true,CharSet=CharSet.Unicode)]static extern IntPtr CommandLineToArgvW(string command,out int count);
    [DllImport("kernel32.dll")]static extern IntPtr LocalFree(IntPtr pointer);
    public static void Run(string directory,Action<bool,string> check){
        Directory.CreateDirectory(directory);string original=Path.Combine(directory,"reading.txt");File.WriteAllText(original,"Reading data remains local.",Encoding.UTF8);
        var library=new Library(Path.Combine(directory,"data"));library.Import(new[]{original},null);var item=library.Db.items[0];
        library.Settings(new Dictionary<string,object>{{"customColorsEnabled",true},{"customLightBg","#abcDef"},{"customDarkGlass","#202124"},{"glassOpacity",55},{"glassBlur",28},{"readerLineHeight",1.65},{"readerLayout","paged"}});
        var reopened=new Library(library.DataDir);check(Convert.ToString(reopened.Db.settings["customLightBg"])=="#abcdef"&&Convert.ToString(reopened.Db.settings["readerLayout"])=="paged","custom colors and reading preferences persist independently of source files");
        bool invalid=false;try{library.Settings(new Dictionary<string,object>{{"customLightBg","#ffffff"},{"glassOpacity",200}});}catch(InvalidDataException){invalid=true;}
        check(invalid&&Convert.ToString(new Library(library.DataDir).Db.settings["customLightBg"])=="#abcdef","invalid appearance batches do not persist partial changes");
        library.Update(item.id,new Dictionary<string,object>{{"bookmarks",new[]{new ReadingBookmark{id="local-bookmark",name="A thought",chapter=1,position=.375}}}});
        var bookmark=new Library(library.DataDir).Find(item.id).bookmarks.Single();check(bookmark.chapter==1&&bookmark.position==.375&&File.ReadAllText(original)=="Reading data remains local.","bookmarks survive restart without modifying original reading content");
        bool badBookmark=false;try{library.Update(item.id,new Dictionary<string,object>{{"bookmarks",new[]{new ReadingBookmark{id="bad",chapter=-1}}}});}catch(InvalidDataException){badBookmark=true;}
        check(badBookmark&&new Library(library.DataDir).Find(item.id).bookmarks.Count==1,"invalid bookmarks cannot replace saved locations");
        var values=new[]{"https://example.org/?x=1&y=2","a path ending in \\","embedded \" quotes","中文 folder",""};
        int count;IntPtr argv=CommandLineToArgvW("kok.exe "+String.Join(" ",values.Select(DownloadTools.QuoteArgument)),out count);
        try{check(argv!=IntPtr.Zero&&count==values.Length+1&&values.Select((value,n)=>Marshal.PtrToStringUni(Marshal.ReadIntPtr(argv,(n+1)*IntPtr.Size))==value).All(x=>x),"Windows argument parsing preserves quotes, Unicode, trailing slashes and shell characters as data");}finally{if(argv!=IntPtr.Zero)LocalFree(argv);}
    }
}
