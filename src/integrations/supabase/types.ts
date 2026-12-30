// Written for this repository: only the tables and the function the MCP code uses.
type Table<Row> = { Row: Row; Insert: Partial<Row>; Update: Partial<Row>; Relationships: [] };

export type Database = {
  public: {
    Tables: {
      documents: Table<{
        doc_key: string;
        title: string;
        publisher: string;
        published: string;
        topics: string[];
        official_url: string;
        rights_status: string;
        rights_note: string;
        pages: number | null;
        summary: string;
        original_filename: string | null;
        has_file: boolean | null;
        file_bytes: number | null;
      }>;
      mcp_settings: Table<{
        id: number;
        enabled: boolean;
        hourly_limit: number;
        daily_limit: number;
      }>;
      mcp_search_counts: Table<{
        day: string;
        hour: number;
        searches: number;
        refused: number;
      }>;
    };
    Views: Record<never, never>;
    Functions: {
      consume_mcp_quota: { Args: Record<PropertyKey, never>; Returns: string };
    };
    Enums: Record<never, never>;
    CompositeTypes: Record<never, never>;
  };
};
