-- Full-text search over notes (FTS5 external-content table kept in sync by triggers).
CREATE VIRTUAL TABLE `notes_fts` USING fts5(path, content, content='notes', content_rowid='rowid');
--> statement-breakpoint
CREATE TRIGGER `notes_ai` AFTER INSERT ON `notes` BEGIN
    INSERT INTO notes_fts (rowid, path, content) VALUES (new.rowid, new.path, new.content);
END;
--> statement-breakpoint
CREATE TRIGGER `notes_ad` AFTER DELETE ON `notes` BEGIN
    INSERT INTO notes_fts (notes_fts, rowid, path, content) VALUES ('delete', old.rowid, old.path, old.content);
END;
--> statement-breakpoint
CREATE TRIGGER `notes_au` AFTER UPDATE ON `notes` BEGIN
    INSERT INTO notes_fts (notes_fts, rowid, path, content) VALUES ('delete', old.rowid, old.path, old.content);
    INSERT INTO notes_fts (rowid, path, content) VALUES (new.rowid, new.path, new.content);
END;
