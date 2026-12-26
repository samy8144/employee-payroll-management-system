import { openDb } from './src/db.js';
import { seed } from './src/seed.js';
import { createApp } from './src/app.js';

const db = await openDb();
await seed(db);

const port = Number(process.env.PORT || 3000);
createApp(db).listen(port, '127.0.0.1', () => {
  console.log(`PeopleDesk running at http://localhost:${port} (${process.env.DB === 'mysql' ? 'MySQL' : 'SQLite'})`);
  console.log('HR admin: hr@demo.local / Admin@123');
  console.log('Employee: rahul@demo.local / Welcome@123');
});
