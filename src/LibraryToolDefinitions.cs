namespace kok {
    internal static class LibraryToolDefinitions {
        internal static AgentToolSpec[] Tools() {
            return new[] {
                ActionSchemas.Tool("search_library", capabilityId: "agent.search_library"),
                ActionSchemas.Tool("read_items", capabilityId: "agent.read_items", validate: AgentReading.ValidateReadItems),
                ActionSchemas.Tool("list_collections", capabilityId: "agent.list_collections"),
                ActionSchemas.Tool("set_collection", write: true, capabilityId: "agent.set_collection"),
                ActionSchemas.Tool("add_tags", write: true, capabilityId: "agent.add_tags"),
                ActionSchemas.Tool("write_note", write: true, capabilityId: "agent.write_note"),
                ActionSchemas.Tool("open_item", write: true, capabilityId: "agent.open_item")
            };
        }
    }
}
