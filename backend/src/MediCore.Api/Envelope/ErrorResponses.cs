using System.Text.Json;
using MediCore.Domain.Common;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.ModelBinding;
using Microsoft.Extensions.Options;

namespace MediCore.Api.Envelope;

/// <summary>One place that turns failures into envelopes, for every refusal point in the pipeline.</summary>
public static class ErrorResponses
{
    public static int StatusFor(DomainException exception) => exception switch
    {
        ValidationFailedException => StatusCodes.Status400BadRequest,
        AuthenticationFailedException => StatusCodes.Status401Unauthorized,
        ForbiddenException => StatusCodes.Status403Forbidden,
        NotFoundException => StatusCodes.Status404NotFound,
        ConflictException => StatusCodes.Status409Conflict,
        BusinessRuleException => StatusCodes.Status422UnprocessableEntity,
        TooManyRequestsException => StatusCodes.Status429TooManyRequests,
        _ => StatusCodes.Status400BadRequest,
    };

    public static ApiResponse<object> For(DomainException exception, HttpContext http) =>
        ApiResponse.Fail(StatusFor(exception), exception.Message, new ApiErrorPayload
        {
            Code = exception.Code,
            Fields = exception.Fields is { Count: > 0 } fields ? fields : null,
            Meta = exception.Meta,
            TraceId = http.TraceIdentifier,
        });

    public static ApiResponse<object> For(int status, string code, string message, HttpContext http, IReadOnlyDictionary<string, object?>? meta = null) =>
        ApiResponse.Fail(status, message, new ApiErrorPayload { Code = code, Meta = meta, TraceId = http.TraceIdentifier });

    /// <summary>Writes an envelope straight to the response (outside MVC: middleware, auth, rate limiter).</summary>
    public static async Task WriteAsync(HttpContext http, ApiResponse<object> envelope)
    {
        if (http.Response.HasStarted)
        {
            return;
        }

        var json = http.RequestServices.GetRequiredService<IOptions<Microsoft.AspNetCore.Http.Json.JsonOptions>>().Value.SerializerOptions;
        http.Response.StatusCode = envelope.StatusCode;
        http.Response.ContentType = "application/json; charset=utf-8";
        await JsonSerializer.SerializeAsync(http.Response.Body, envelope, json, http.RequestAborted);
    }

    /// <summary>
    /// Model-binding failures (malformed JSON, a missing required property) are 400 envelopes with
    /// field errors — NSS wrapped these as <c>isSuccess: true</c>; fixed here.
    /// </summary>
    public static IActionResult InvalidModelState(ActionContext context)
    {
        var fields = context.ModelState
            .Where(entry => entry.Value is { Errors.Count: > 0 })
            .GroupBy(entry => FieldName(entry.Key))
            .ToDictionary(
                group => group.Key,
                group => group.SelectMany(entry => entry.Value!.Errors).Select(Message).Distinct().ToArray(),
                StringComparer.Ordinal);

        // An unparseable body also reports "the request field is required"; say it once, plainly.
        if (fields.TryGetValue("body", out var body) && body.Contains(InvalidJson))
        {
            fields["body"] = [InvalidJson];
        }

        var envelope = ApiResponse.Fail(StatusCodes.Status400BadRequest, "One or more fields are invalid.", new ApiErrorPayload
        {
            Code = ErrorCodes.ValidationError,
            Fields = fields,
            TraceId = context.HttpContext.TraceIdentifier,
        });
        return new BadRequestObjectResult(envelope);
    }

    /// <summary>"$.permissionCodes[2]" → "permissionCodes[2]"; "$", "" or the parameter name → "body".</summary>
    public static string FieldName(string key)
    {
        if (key.StartsWith("$.", StringComparison.Ordinal))
        {
            key = key[2..];
        }
        else if (key is "$" or "" or "request" or "body")
        {
            return "body";
        }

        return string.Join('.', key.Split('.').Select(part => part.Length == 0 ? part : char.ToLowerInvariant(part[0]) + part[1..]));
    }

    private const string InvalidJson = "The request body is not valid JSON.";

    /// <summary>Parser internals (line numbers, CLR type names) never reach the client.</summary>
    private static string Message(ModelError error)
    {
        var message = error.ErrorMessage;
        if (error.Exception is JsonException || message.Contains("LineNumber:", StringComparison.Ordinal))
        {
            return message.StartsWith("The JSON value could not be converted", StringComparison.Ordinal)
                ? "The value has the wrong type or format."
                : InvalidJson;
        }

        return string.IsNullOrWhiteSpace(message) ? "The value is invalid." : message;
    }
}
