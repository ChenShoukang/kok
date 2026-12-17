using System;
using System.Collections.Generic;
using System.Threading;

namespace kok {
    // Thin bridge to runtime/executors/ooxml/executor.ts (ooxml.cjs).
    public static class AgentSlides {
        public static byte[] Build(Dictionary<string, object> args) {
            var slides = AgentTaskState.Get<List<Dictionary<string, object>>>(args, "slides");
            string theme = args != null && args.ContainsKey("theme") ? Convert.ToString(args["theme"]) : "editorial";
            var reply = LocalExecutors.Run("ooxml.cjs", "演示文稿", "build_deck", new { slides, theme }, CancellationToken.None, maxResultLength: 48000000);
            return Convert.FromBase64String(ModuleContext.Text(reply, "base64"));
        }
    }
}
