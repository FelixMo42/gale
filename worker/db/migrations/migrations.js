import journal from './meta/_journal.json';
import m0000 from './0000_clever_proteus.sql';
import m0001 from './0001_notes_fts.sql';
import m0002 from './0002_passkeys.sql';
import m0003 from './0003_voice_notes.sql';
import m0004 from './0004_voice_notes_fts.sql';

  export default {
    journal,
    migrations: {
      m0000,
m0001,
m0002,
m0003,
m0004
    }
  }
  