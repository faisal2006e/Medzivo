using System.Diagnostics;
using MediCore.Infrastructure.Backups;
using MediCore.IntegrationTests.Infrastructure;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Options;
using Npgsql;

namespace MediCore.IntegrationTests;

/// <summary>A real backup by pg_dump, restored by pg_restore into another database, with its rows in it.</summary>
public sealed class PgDumpBackupWriterTests
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private static readonly string Server = Environment.GetEnvironmentVariable("MEDICORE_TEST_DB") is { Length: > 0 } configured ? configured : TestDatabase.DefaultServer;

    private static readonly string PgBin = Environment.GetEnvironmentVariable("MEDICORE_PG_BIN") is { Length: > 0 } configured
        ? configured
        : OperatingSystem.IsWindows() ? @"C:\Program Files\PostgreSQL\17\bin" : "/usr/bin";

    private static string For(string database) => new NpgsqlConnectionStringBuilder(Server) { Database = database, Pooling = false }.ConnectionString;

    private static PgDumpBackupWriter Writer(string folder) => new(
        Options.Create(new BackupOptions { Folder = folder, PgBin = PgBin }),
        new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?> { ["ConnectionStrings:Default"] = For("postgres") }).Build());

    [Fact]
    public async Task What_is_backed_up_can_be_restored()
    {
        Assert.SkipUnless(Directory.Exists(PgBin), $"PostgreSQL's programs are not in {PgBin}; set MEDICORE_PG_BIN.");
        var folder = Directory.CreateTempSubdirectory("medicore-backup-").FullName;
        var (source, restored) = ($"medicore_bw_{Guid.NewGuid():N}", $"medicore_br_{Guid.NewGuid():N}");
        try
        {
            await ExecuteAsync("postgres", $"CREATE DATABASE \"{source}\"");
            await ExecuteAsync("postgres", $"CREATE DATABASE \"{restored}\"");
            await ExecuteAsync(source, "CREATE TABLE visits (id int PRIMARY KEY, note text); INSERT INTO visits VALUES (1, 'séen'), (2, 'again')");

            var writer = Writer(folder);
            writer.Missing.ShouldBeNull();
            var file = Path.Combine(folder, "a clinic.dump");
            await writer.BackupAsync(source, file, Ct);
            new FileInfo(file).Length.ShouldBeGreaterThan(0);

            var server = new NpgsqlConnectionStringBuilder(Server);
            var start = new ProcessStartInfo(Path.Combine(PgBin, OperatingSystem.IsWindows() ? "pg_restore.exe" : "pg_restore")) { UseShellExecute = false, CreateNoWindow = true };
            foreach (var argument in new[] { "--host", server.Host!, "--port", $"{server.Port}", "--username", server.Username!, "--dbname", restored, "--exit-on-error", file })
            {
                start.ArgumentList.Add(argument);
            }

            start.Environment["PGPASSWORD"] = server.Password;
            using var restore = Process.Start(start)!;
            await restore.WaitForExitAsync(Ct);
            restore.ExitCode.ShouldBe(0);
            await using var connection = new NpgsqlConnection(For(restored));
            await connection.OpenAsync(Ct);
            await using var command = new NpgsqlCommand("SELECT string_agg(note, ',' ORDER BY id) FROM visits", connection);
            (await command.ExecuteScalarAsync(Ct)).ShouldBe("séen,again");
        }
        finally
        {
            foreach (var database in new[] { source, restored })
            {
                await ExecuteAsync("postgres", $"DROP DATABASE IF EXISTS \"{database}\" WITH (FORCE)");
            }

            Directory.Delete(folder, recursive: true);
        }
    }

    [Fact]
    public async Task A_database_that_does_not_exist_is_an_error_not_an_empty_file()
    {
        Assert.SkipUnless(Directory.Exists(PgBin), $"PostgreSQL's programs are not in {PgBin}; set MEDICORE_PG_BIN.");
        var problem = await Should.ThrowAsync<InvalidOperationException>(() => Writer(Path.GetTempPath()).BackupAsync("medicore_no_such_database", Path.Combine(Path.GetTempPath(), "never.dump"), Ct));
        problem.Message.ShouldContain("does not exist");
        problem.Message.ShouldNotContain(new NpgsqlConnectionStringBuilder(Server).Password!);
    }

    private static async Task ExecuteAsync(string database, string sql)
    {
        await using var connection = new NpgsqlConnection(For(database));
        await connection.OpenAsync(Ct);
        // Creating or dropping a database waits for a checkpoint, which is slow while other suites run.
        await using var command = new NpgsqlCommand(sql, connection) { CommandTimeout = 180 };
        await command.ExecuteNonQueryAsync(Ct);
    }
}
