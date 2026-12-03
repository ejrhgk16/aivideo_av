import { Table, TableColumn, type MigrationInterface, type QueryRunner } from 'typeorm';

const auditedColumns = () => [
  { name: 'created_at', type: 'datetime', precision: 3, default: 'CURRENT_TIMESTAMP(3)', isNullable: false },
  { name: 'updated_at', type: 'datetime', precision: 3, default: 'CURRENT_TIMESTAMP(3)', isNullable: false },
];

async function addCheck(queryRunner: QueryRunner, table: string, name: string, expression: string): Promise<void> {
  // TypeORM's MySQL driver does not create CHECK constraints from Table options; follow InitAiDrama.
  await queryRunner.query(`ALTER TABLE \`${table}\` ADD CONSTRAINT \`${name}\` CHECK (${expression})`);
}

export class AddSocialLoginOnboarding20261201000000 implements MigrationInterface {
  name = 'AddSocialLoginOnboarding20261201000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const users = await queryRunner.getTable('users');
    if (!users) throw new Error('The users table is required before adding social login.');
    if (users.findColumnByName('birth_date') || users.findColumnByName('onboarding_completed_at')) {
      throw new Error('users onboarding columns already exist; inspect the schema before migrating.');
    }

    await queryRunner.addColumns('users', [
      new TableColumn({ name: 'birth_date', type: 'date', isNullable: true }),
      new TableColumn({ name: 'onboarding_completed_at', type: 'datetime', precision: 3, isNullable: true }),
    ]);

    await queryRunner.createTable(new Table({
      name: 'user_social_accounts',
      engine: 'InnoDB',
      columns: [
        { name: 'id', type: 'int', unsigned: true, isPrimary: true, isGenerated: true, generationStrategy: 'increment' },
        { name: 'user_id', type: 'int', unsigned: true, isNullable: false },
        { name: 'provider', type: 'varchar', length: '16', isNullable: false },
        { name: 'provider_user_id', type: 'varchar', length: '191', isNullable: false },
        ...auditedColumns(),
      ],
      indices: [
        { name: 'uq_user_social_accounts_provider_user', columnNames: ['provider', 'provider_user_id'], isUnique: true },
        { name: 'idx_user_social_accounts_user_id', columnNames: ['user_id'] },
      ],
    }));
    await addCheck(queryRunner, 'user_social_accounts', 'chk_user_social_accounts_provider', "provider IN ('GOOGLE','KAKAO','NAVER')");

    await queryRunner.createTable(new Table({
      name: 'user_terms_agreements',
      engine: 'InnoDB',
      columns: [
        { name: 'id', type: 'int', unsigned: true, isPrimary: true, isGenerated: true, generationStrategy: 'increment' },
        { name: 'user_id', type: 'int', unsigned: true, isNullable: false },
        { name: 'terms_type', type: 'varchar', length: '16', isNullable: false },
        { name: 'terms_version', type: 'varchar', length: '32', isNullable: false },
        { name: 'agreed_at', type: 'datetime', precision: 3, isNullable: false },
        ...auditedColumns(),
      ],
      indices: [
        {
          name: 'uq_user_terms_agreements_user_type_version',
          columnNames: ['user_id', 'terms_type', 'terms_version'],
          isUnique: true,
        },
      ],
    }));
    await addCheck(queryRunner, 'user_terms_agreements', 'chk_user_terms_agreements_terms_type', "terms_type IN ('TERMS','PRIVACY')");
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.dropTable('user_terms_agreements', true);
    await queryRunner.dropTable('user_social_accounts', true);
    const users = await queryRunner.getTable('users');
    if (users?.findColumnByName('onboarding_completed_at')) await queryRunner.dropColumn('users', 'onboarding_completed_at');
    if (users?.findColumnByName('birth_date')) await queryRunner.dropColumn('users', 'birth_date');
  }
}
