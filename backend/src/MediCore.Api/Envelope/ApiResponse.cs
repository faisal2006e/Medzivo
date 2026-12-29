using System.Text.Json.Serialization;

namespace MediCore.Api.Envelope;

/// <summary>
/// The response envelope every endpoint returns (the shape the ported grid, report viewer and
/// API client expect). Real HTTP status codes are always used alongside it.
/// </summary>
public sealed record ApiResponse<T>(bool IsSuccess, int StatusCode, string Message, T? Response, ApiErrorPayload? Errors);

public sealed record ApiErrorPayload
{
    public required string Code { get; init; }

    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public IReadOnlyDictionary<string, string[]>? Fields { get; init; }

    public string? TraceId { get; init; }

    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public IReadOnlyDictionary<string, object?>? Meta { get; init; }
}

public static class ApiResponse
{
    public static ApiResponse<T> Ok<T>(T response, int statusCode = 200, string message = "") =>
        new(true, statusCode, message, response, null);

    public static ApiResponse<object> Fail(int statusCode, string message, ApiErrorPayload errors) =>
        new(false, statusCode, message, null, errors);

    public static bool IsEnvelope(object? value) =>
        value is not null && value.GetType() is { IsGenericType: true } type && type.GetGenericTypeDefinition() == typeof(ApiResponse<>);
}
