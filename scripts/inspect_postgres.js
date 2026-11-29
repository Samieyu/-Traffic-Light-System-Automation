require('dotenv').config({
  path: require('path').join(__dirname, '../.env')
});

const db = require('../src/db/pool');

async function inspectDatabase() {
  try {
    console.log('\n========== SUPABASE DATABASE ==========\n');

    const database = await db.query(`
      SELECT
        current_database() AS database,
        current_user AS username,
        version() AS version
    `);

    console.log('DATABASE INFORMATION:');
    console.log(database.rows[0]);

    const tables = await db.query(`
      SELECT
        table_schema,
        table_name
      FROM information_schema.tables
      WHERE table_schema = 'public'
        AND table_type = 'BASE TABLE'
      ORDER BY table_name
    `);

    console.log('\n========== EXISTING TABLES ==========\n');

    if (tables.rows.length === 0) {
      console.log('No public tables found.');
    } else {
      for (const table of tables.rows) {
        console.log(`${table.table_schema}.${table.table_name}`);
      }
    }

    console.log(`\nTotal tables: ${tables.rows.length}`);

    console.log('\n========== TABLE COLUMNS ==========\n');

    for (const table of tables.rows) {
      const columns = await db.query(`
        SELECT
          column_name,
          data_type,
          is_nullable
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = $1
        ORDER BY ordinal_position
      `, [table.table_name]);

      console.log(`\nTABLE: ${table.table_name}`);

      for (const column of columns.rows) {
        console.log(
          `  ${column.column_name} | ${column.data_type} | nullable: ${column.is_nullable}`
        );
      }
    }

    console.log('\n========== INSPECTION COMPLETE ==========\n');

  } catch (error) {
    console.error('Database inspection failed:', {
      code: error.code || 'UNKNOWN_ERROR'
    });

    process.exitCode = 1;

  } finally {
    await db.end();
  }
}

inspectDatabase();
