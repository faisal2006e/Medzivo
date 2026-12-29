using MediCore.Application.Common.Abstractions;
using MediCore.Domain.Settings;
using MediCore.IntegrationTests.Infrastructure;

namespace MediCore.IntegrationTests;

/// <summary>BR-34: gap-free numbering allocated inside the posting transaction. Each test owns one document type.</summary>
public sealed class DocumentNumberTests(TestDatabase database)
{
    [Fact]
    public async Task Numbers_are_consecutive_and_formatted()
    {
        await using var scope = database.Scope();
        var db = scope.Db();
        var numbers = scope.Get<IDocumentNumberGenerator>();

        await using var transaction = await db.Database.BeginTransactionAsync(TestContext.Current.CancellationToken);
        var first = await numbers.NextAsync(SequenceKind.Prescription, TestContext.Current.CancellationToken);
        var second = await numbers.NextAsync(SequenceKind.Prescription, TestContext.Current.CancellationToken);
        await transaction.CommitAsync(TestContext.Current.CancellationToken);

        first.ShouldBe("RX-000001");
        second.ShouldBe("RX-000002");
    }

    [Fact]
    public async Task A_rolled_back_number_is_given_back()
    {
        string rolledBack;
        await using (var scope = database.Scope())
        {
            var db = scope.Db();
            await using var transaction = await db.Database.BeginTransactionAsync(TestContext.Current.CancellationToken);
            rolledBack = await scope.Get<IDocumentNumberGenerator>().NextAsync(SequenceKind.LabOrder, TestContext.Current.CancellationToken);
            await transaction.RollbackAsync(TestContext.Current.CancellationToken);
        }

        await using (var scope = database.Scope())
        {
            var db = scope.Db();
            await using var transaction = await db.Database.BeginTransactionAsync(TestContext.Current.CancellationToken);
            var next = await scope.Get<IDocumentNumberGenerator>().NextAsync(SequenceKind.LabOrder, TestContext.Current.CancellationToken);
            await transaction.CommitAsync(TestContext.Current.CancellationToken);
            next.ShouldBe(rolledBack);
        }
    }

    [Fact]
    public async Task Allocation_outside_a_transaction_is_refused()
    {
        await using var scope = database.Scope();
        await Should.ThrowAsync<InvalidOperationException>(() => scope.Get<IDocumentNumberGenerator>().NextAsync(SequenceKind.Patient, TestContext.Current.CancellationToken));
    }

    [Fact]
    public async Task Concurrent_desks_get_unique_gap_free_numbers()
    {
        const int desks = 12;
        var results = await Task.WhenAll(Enumerable.Range(0, desks).Select(async _ =>
        {
            await using var scope = database.Scope();
            var db = scope.Db();
            await using var transaction = await db.Database.BeginTransactionAsync(TestContext.Current.CancellationToken);
            var number = await scope.Get<IDocumentNumberGenerator>().NextAsync(SequenceKind.Appointment, TestContext.Current.CancellationToken);
            await Task.Delay(20, TestContext.Current.CancellationToken); // hold the row lock while others queue
            await transaction.CommitAsync(TestContext.Current.CancellationToken);
            return number;
        }));

        results.Order().ShouldBe(Enumerable.Range(1, desks).Select(n => $"APT-{n:D6}"));
    }
}
