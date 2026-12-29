using System.Globalization;
using System.Text.Json;
using MediCore.Domain.Common;

namespace MediCore.Application.Common.Reports;

/// <summary>
/// The raw arguments of a run and the field errors found while reading them. Only what a
/// report's parameters ask for is read; anything else in the request is ignored.
/// </summary>
public sealed class ReportArguments(IReadOnlyDictionary<string, string?> raw)
{
    private readonly Dictionary<string, List<string>> errors = new(StringComparer.Ordinal);

    public IReadOnlyDictionary<string, string?> Raw => raw;

    public string? Text(string key) =>
        raw.TryGetValue(key, out var value) && !string.IsNullOrWhiteSpace(value) ? value.Trim() : null;

    public DateOnly? Date(string key)
    {
        var text = Text(key);
        if (text is null) return null;
        if (DateOnly.TryParseExact(text, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var date)) return date;
        Error(key, "A date, like 2026-09-01.");
        return null;
    }

    public int? Id(string key)
    {
        var text = Text(key);
        if (text is null) return null;
        if (int.TryParse(text, NumberStyles.None, CultureInfo.InvariantCulture, out var id) && id > 0) return id;
        Error(key, "Not a valid choice.");
        return null;
    }

    public void Error(string key, string message)
    {
        if (!errors.TryGetValue(key, out var list))
        {
            errors[key] = list = [];
        }

        list.Add(message);
    }

    public void ThrowIfAny()
    {
        if (errors.Count > 0)
        {
            throw new ValidationFailedException(
                errors.ToDictionary(e => e.Key, e => e.Value.ToArray(), StringComparer.Ordinal),
                "That report could not be run with these choices.");
        }
    }

    /// <summary>A request body's flat JSON object as text arguments (numbers and booleans as their JSON text).</summary>
    public static ReportArguments FromJson(JsonElement body)
    {
        var values = new Dictionary<string, string?>(StringComparer.Ordinal);
        if (body.ValueKind == JsonValueKind.Object)
        {
            foreach (var property in body.EnumerateObject())
            {
                values[property.Name] = property.Value.ValueKind switch
                {
                    JsonValueKind.String => property.Value.GetString(),
                    JsonValueKind.Number or JsonValueKind.True or JsonValueKind.False => property.Value.GetRawText(),
                    _ => null,
                };
            }
        }

        return new ReportArguments(values);
    }
}

/// <summary>
/// One kind of question: the argument names it sends and how its answer is checked and typed
/// into the run. A data-driven registry — a new kind is one entry here and one control in the
/// Run dialog, not an edit to every report.
/// </summary>
public sealed record ReportParameterKind(
    string Kind,
    IReadOnlyList<string> Arguments,
    Func<ReportRun, ReportParameter, ReportArguments, ReportRun> Bind);

public static class ReportParameterKinds
{
    public const string DateRange = "dateRange";
    public const string Date = "date";
    public const string Month = "month";
    public const string Branch = "branch";
    public const string Doctor = "doctor";
    public const string Patient = "patient";

    /// <summary>
    /// The longest date range a report takes: two years and a day, so this month can be set
    /// beside the same month last year. Longer is a batch job, not a report.
    /// </summary>
    public const int MaxRangeDays = 731;

    /// <summary>The date-range presets a report may start with (and the server assumes when nothing is sent).</summary>
    public static readonly IReadOnlySet<string> RangePresets = new HashSet<string>(StringComparer.Ordinal)
    {
        "today", "yesterday", "week", "month", "lastMonth", "year",
    };

    public static readonly IReadOnlyDictionary<string, ReportParameterKind> All = new Dictionary<string, ReportParameterKind>(StringComparer.Ordinal)
    {
        [DateRange] = new(DateRange, ["from", "to"], BindDateRange),
        [Date] = new(Date, ["on"], (run, p, args) =>
        {
            var on = args.Date("on") ?? (p.Default == "today" ? run.Today : null);
            if (p.Required && on is null) args.Error("on", "Choose a date.");
            return run with { On = on };
        }),
        [Month] = new(Month, ["month"], (run, p, args) =>
        {
            var text = args.Text("month");
            DateOnly? month = null;
            if (text is not null)
            {
                if (DateOnly.TryParseExact(text + "-01", "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var parsed)) month = parsed;
                else args.Error("month", "A month, like 2026-09.");
            }

            month ??= p.Default == "current" ? new DateOnly(run.Today.Year, run.Today.Month, 1) : null;
            if (p.Required && month is null) args.Error("month", "Choose a month.");
            return run with { Month = month };
        }),
        [Branch] = IdKind(Branch, "branchId", (run, id) => run with { BranchId = id }),
        [Doctor] = IdKind(Doctor, "doctorId", (run, id) => run with { DoctorId = id }),
        [Patient] = IdKind(Patient, "patientId", (run, id) => run with { PatientId = id }),
    };

    private static ReportParameterKind IdKind(string kind, string argument, Func<ReportRun, int?, ReportRun> set) =>
        new(kind, [argument], (run, p, args) =>
        {
            var id = args.Id(argument);
            if (p.Required && id is null && args.Text(argument) is null) args.Error(argument, "Choose one.");
            return set(run, id);
        });

    private static ReportRun BindDateRange(ReportRun run, ReportParameter parameter, ReportArguments args)
    {
        var from = args.Date("from");
        var to = args.Date("to");
        if (from is null && to is null && args.Text("from") is null && args.Text("to") is null && parameter.Default is { } preset)
        {
            (from, to) = Preset(preset, run.Today);
        }

        if (parameter.Required && (from is null || to is null))
        {
            args.Error(from is null ? "from" : "to", "Choose a date range.");
        }
        else if (from is { } start && to is { } end)
        {
            if (end < start)
            {
                args.Error("to", "The end is before the start.");
            }
            else if (end.DayNumber - start.DayNumber > MaxRangeDays)
            {
                args.Error("to", $"At most {MaxRangeDays} days at a time.");
            }
        }

        return run with { From = from, To = to };
    }

    /// <summary>A preset's first and last day, in the business's calendar (a week is the last seven days).</summary>
    public static (DateOnly? From, DateOnly? To) Preset(string preset, DateOnly today) => preset switch
    {
        "today" => (today, today),
        "yesterday" => (today.AddDays(-1), today.AddDays(-1)),
        "week" => (today.AddDays(-6), today),
        "month" => (new DateOnly(today.Year, today.Month, 1), today),
        "lastMonth" => (new DateOnly(today.Year, today.Month, 1).AddMonths(-1), new DateOnly(today.Year, today.Month, 1).AddDays(-1)),
        "year" => (new DateOnly(today.Year, 1, 1), today),
        _ => (null, null),
    };
}
