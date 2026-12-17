-- Full-text search over audio notes (FTS5 external-content table kept in sync by triggers).
CREATE VIRTUAL TABLE `voice_notes_fts` USING fts5(title, transcript, summary, tags, content='voice_notes', content_rowid='rowid');
--> statement-breakpoint
CREATE TRIGGER `voice_notes_ai` AFTER INSERT ON `voice_notes` BEGIN
    INSERT INTO voice_notes_fts (rowid, title, transcript, summary, tags) VALUES (new.rowid, new.title, new.transcript, new.summary, new.tags);
END;
--> statement-breakpoint
CREATE TRIGGER `voice_notes_ad` AFTER DELETE ON `voice_notes` BEGIN
    INSERT INTO voice_notes_fts (voice_notes_fts, rowid, title, transcript, summary, tags) VALUES ('delete', old.rowid, old.title, old.transcript, old.summary, old.tags);
END;
--> statement-breakpoint
CREATE TRIGGER `voice_notes_au` AFTER UPDATE ON `voice_notes` BEGIN
    INSERT INTO voice_notes_fts (voice_notes_fts, rowid, title, transcript, summary, tags) VALUES ('delete', old.rowid, old.title, old.transcript, old.summary, old.tags);
    INSERT INTO voice_notes_fts (rowid, title, transcript, summary, tags) VALUES (new.rowid, new.title, new.transcript, new.summary, new.tags);
END;
