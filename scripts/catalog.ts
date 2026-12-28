import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'

const dataDir = new URL('../.evolvio/', import.meta.url)
const databasePath = fileURLToPath(new URL('catalog.sqlite', dataDir))
const seedPath = new URL('../catalog/finance.sql', import.meta.url)

function main() {
  const [command = 'list', id, ...extra] = process.argv.slice(2)
  if (!['seed', 'list', 'show'].includes(command) || (command === 'show') !== Boolean(id) || extra.length) {
    throw new Error('Run npm run catalog -- seed, list, or show <id>.')
  }

  const seeding = command === 'seed'
  if (seeding) mkdirSync(dataDir, { recursive: true })
  else if (!existsSync(databasePath)) throw new Error('Create the local catalog with npm run catalog -- seed.')

  const database = new DatabaseSync(databasePath, { readOnly: !seeding, timeout: 5_000 })
  try {
    if (seeding) {
      database.exec(readFileSync(seedPath, 'utf8'))
      console.log('Seeded .evolvio/catalog.sqlite')
    }
    if (command === 'show') {
      const entry = database.prepare('SELECT * FROM api_catalog WHERE id = ?').get(id)
      if (!entry) throw new Error(`No catalog entry matches ${id}. Run npm run catalog -- list to see the IDs.`)
      console.log(JSON.stringify(entry, null, 2))
      return
    }
    console.table(database.prepare('SELECT id, name, workload, access FROM api_catalog ORDER BY id').all())
  } finally {
    database.close()
  }
}

try {
  main()
} catch (error) {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
}
