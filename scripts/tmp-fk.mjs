import { PrismaClient } from '@prisma/client';
const p = new PrismaClient();
const rows = await p.$queryRawUnsafe(`
  SELECT tc.constraint_name, tc.table_name, kcu.column_name,
         rc.update_rule, rc.delete_rule
  FROM information_schema.table_constraints tc
  JOIN information_schema.key_column_usage kcu
    ON tc.constraint_name = kcu.constraint_name AND tc.table_name = kcu.table_name
  JOIN information_schema.referential_constraints rc
    ON tc.constraint_name = rc.constraint_name AND tc.constraint_schema = rc.constraint_schema
  WHERE tc.constraint_type = 'FOREIGN KEY'
    AND tc.table_name IN ('Job','Asset','Note','Generation')
  ORDER BY tc.table_name, kcu.column_name;
`);
console.log(JSON.stringify(rows, null, 2));
await p.$disconnect();
