using System.Reflection;

namespace MediCore.Application.Features.Reports.Builder;

/// <summary>
/// Where a built report's values land on the way back from the database (docs/32 §2).
///
/// <para>
/// A report whose columns are chosen at run time has no row type to project into — and EF Core will
/// not project into a dictionary. So every column is given a numbered slot of its own kind, and the
/// query projects into this: <c>new ReportBuffer { S0 = r.ProductName, D0 = g.Sum(…) }</c>, which is
/// an ordinary member initialisation EF translates like any other. The compiler remembers which
/// slot each column took and turns the buffers back into the dictionaries the viewer reads.
/// </para>
///
/// <para>
/// The slot counts are what a report can hold, which is why they are generous rather than exact: a
/// column past them is refused when the blueprint is checked, with the count in the message.
/// </para>
/// </summary>
public sealed class ReportBuffer
{
    public const int Numbers = 12;
    public const int Texts = 8;
    public const int Dates = 4;
    public const int Times = 4;
    public const int Counts = 8;
    public const int Flags = 4;

    public decimal? D0 { get; set; }
    public decimal? D1 { get; set; }
    public decimal? D2 { get; set; }
    public decimal? D3 { get; set; }
    public decimal? D4 { get; set; }
    public decimal? D5 { get; set; }
    public decimal? D6 { get; set; }
    public decimal? D7 { get; set; }
    public decimal? D8 { get; set; }
    public decimal? D9 { get; set; }
    public decimal? D10 { get; set; }
    public decimal? D11 { get; set; }

    public string? S0 { get; set; }
    public string? S1 { get; set; }
    public string? S2 { get; set; }
    public string? S3 { get; set; }
    public string? S4 { get; set; }
    public string? S5 { get; set; }
    public string? S6 { get; set; }
    public string? S7 { get; set; }

    public DateOnly? O0 { get; set; }
    public DateOnly? O1 { get; set; }
    public DateOnly? O2 { get; set; }
    public DateOnly? O3 { get; set; }

    public DateTime? T0 { get; set; }
    public DateTime? T1 { get; set; }
    public DateTime? T2 { get; set; }
    public DateTime? T3 { get; set; }

    public int? N0 { get; set; }
    public int? N1 { get; set; }
    public int? N2 { get; set; }
    public int? N3 { get; set; }
    public int? N4 { get; set; }
    public int? N5 { get; set; }
    public int? N6 { get; set; }
    public int? N7 { get; set; }

    public bool? B0 { get; set; }
    public bool? B1 { get; set; }
    public bool? B2 { get; set; }
    public bool? B3 { get; set; }

    /// <summary>The kinds of slot there are, in the order the compiler tries them.</summary>
    public enum Slot
    {
        Number,
        Text,
        Date,
        Time,
        Count,
        Flag,
    }

    private static readonly Dictionary<Slot, (string Prefix, int Count, Type Type)> Kinds = new()
    {
        [Slot.Number] = ("D", Numbers, typeof(decimal?)),
        [Slot.Text] = ("S", Texts, typeof(string)),
        [Slot.Date] = ("O", Dates, typeof(DateOnly?)),
        [Slot.Time] = ("T", Times, typeof(DateTime?)),
        [Slot.Count] = ("N", Counts, typeof(int?)),
        [Slot.Flag] = ("B", Flags, typeof(bool?)),
    };

    public static int CountOf(Slot slot) => Kinds[slot].Count;

    public static Type TypeOf(Slot slot) => Kinds[slot].Type;

    public static PropertyInfo Property(Slot slot, int index)
    {
        var (prefix, count, _) = Kinds[slot];
        return index < count
            ? typeof(ReportBuffer).GetProperty($"{prefix}{index}")!
            : throw new InvalidOperationException($"A report has at most {count} {slot} columns.");
    }
}
