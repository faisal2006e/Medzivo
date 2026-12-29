using System.Globalization;
using System.Net;
using System.Net.Http.Json;
using System.Text.Json.Nodes;

namespace MediCore.Api.Tests.Infrastructure;

/// <summary>
/// Test data made through the API, as a user would make it.
/// </summary>
internal static class ApiData
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    public static string Tag() => Guid.NewGuid().ToString("N")[..10];

    public static int Id(JsonNode node) => node["id"]!.GetValue<int>();

    public static long LongId(JsonNode node) => node["id"]!.GetValue<long>();

    public static decimal Dec(JsonNode? node) => decimal.Parse(node!.GetValue<string>(), NumberStyles.Number, CultureInfo.InvariantCulture);

    /// <summary>The field names of a VALIDATION_ERROR envelope, sorted.</summary>
    public static string[] Fields(JsonNode failure) =>
        [.. failure["errors"]!["fields"]!.AsObject().Select(f => f.Key).Order(StringComparer.Ordinal)];

    public static int LookupId(JsonNode lookup, string label) =>
        int.Parse(lookup["items"]!.AsArray().First(i => i!["label"]!.GetValue<string>() == label)!["value"]!.GetValue<string>(), CultureInfo.InvariantCulture);

    public static async Task<int> MainBranchAsync(HttpClient client) =>
        int.Parse((await client.GetAsync("/api/branches/lookup", Ct).OkAsync())["items"]!.AsArray().First(i => i!["badge"]!.GetValue<string>() == "MAIN")!["value"]!.GetValue<string>(), CultureInfo.InvariantCulture);

    public static async Task<JsonNode> PatientAsync(HttpClient client, string? name = null, int? branchId = null) =>
        await client.PostAsJsonAsync("/api/patients", new { fullName = name ?? $"Patient {Tag()}", dateOfBirth = "1984-03-02", gender = "female", phone = "+44 20 7946 0000", branchId }, Ct).OkAsync(HttpStatusCode.Created);

    public static async Task<int> BranchAsync(HttpClient admin) =>
        Id(await admin.PostAsJsonAsync("/api/branches", new { code = "B" + Tag()[..6], name = $"Branch {Tag()}", type = "clinic" }, Ct).OkAsync(HttpStatusCode.Created));

    /// <summary>A user of <paramref name="role"/> who works at <paramref name="branches"/> only, with a doctor's record when they are one.</summary>
    public static async Task<Staff> StaffAsync(this ApiFactory factory, string role, params int[] branches)
    {
        using var admin = await factory.AdminClientAsync();
        var username = "s" + Tag();
        var user = await admin.PostAsJsonAsync("/api/users", new
        {
            username, fullName = $"{role} {username}", password = "Secret-2468", roleId = await admin.RoleIdAsync(role), mustChangePassword = false,
            allBranches = branches.Length == 0, branchIds = branches,
        }, Ct).OkAsync(HttpStatusCode.Created);
        int? doctorId = null;
        if (role == "Doctor")
        {
            doctorId = Id(await admin.PostAsJsonAsync("/api/doctors", new { userId = Id(user), displayName = $"Dr {username}", speciality = "General practice", visitMinutes = 15 }, Ct).OkAsync());
        }

        var client = factory.NewClient();
        await client.LoginAsync(username, "Secret-2468");
        return new Staff(client, Id(user), doctorId);
    }

    public static MultipartFormDataContent Upload(byte[] bytes, string name, string type, params (string Key, string Value)[] fields)
    {
        var form = new MultipartFormDataContent { { new ByteArrayContent(bytes) { Headers = { ContentType = new System.Net.Http.Headers.MediaTypeHeaderValue(type) } }, "file", name } };
        foreach (var (key, value) in fields)
        {
            form.Add(new StringContent(value), key);
        }

        return form;
    }
}

internal sealed record Staff(HttpClient Client, int UserId, int? DoctorId);
