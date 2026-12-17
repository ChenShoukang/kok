namespace kok {
    internal static class DocumentToolDefinitions {
        internal static AgentToolSpec[] Tools() {
            return new[] {
                ActionSchemas.Tool("create_document", write: true, capabilityId: "documents.createDocument")
            }.ConcatDocumentEdits();
        }
    }
}
