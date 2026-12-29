using MediCore.IntegrationTests.Infrastructure;

// One migrated, seeded database for the whole assembly; tests use unique data so they can share it.
[assembly: AssemblyFixture(typeof(TestDatabase))]
