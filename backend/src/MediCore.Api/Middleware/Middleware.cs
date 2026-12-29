using System.Text.RegularExpressions;
using MediCore.Api.Envelope;
using MediCore.Domain.Common;
using Microsoft.AspNetCore.Diagnostics;
using Serilog.Context;

namespace MediCore.Api.Middleware;

/// <summary>
/// Expected failures (DomainException) become their mapped status with the code and message;
/// anything else is a bug: logged with its stack trace, answered with a 500 carrying only the
/// trace id — never exception details.
/// </summary>
public sealed class MediCoreExceptionHandler(ILogger<MediCoreExceptionHandler> logger) : IExceptionHandler
{
    public async ValueTask<bool> TryHandleAsync(HttpContext httpContext, Exception exception, CancellationToken cancellationToken)
    {
        ApiResponse<object> envelope;
        switch (exception)
        {
            case DomainException domain:
                logger.LogDebug("Request refused: {Code} {Message}", domain.Code, domain.Message);
                envelope = ErrorResponses.For(domain, httpContext);
                if (domain is TooManyRequestsException tooMany)
                {
                    httpContext.Response.Headers.RetryAfter = tooMany.RetryAfterSeconds.ToString(System.Globalization.CultureInfo.InvariantCulture);
                }

                break;
            case BadHttpRequestException bad:
                envelope = ErrorResponses.For(bad.StatusCode, ErrorCodes.ValidationError, bad.Message, httpContext);
                break;
            case OperationCanceledException when httpContext.RequestAborted.IsCancellationRequested:
                // The client went away; nobody is listening for a response.
                return true;
            default:
                logger.LogError(exception, "Unhandled exception on {Method} {Path}", httpContext.Request.Method, httpContext.Request.Path);
                envelope = ErrorResponses.For(StatusCodes.Status500InternalServerError, ErrorCodes.InternalError, "An unexpected error occurred.", httpContext);
                break;
        }

        await ErrorResponses.WriteAsync(httpContext, envelope);
        return true;
    }
}

/// <summary>
/// One id per request: taken from <c>X-Correlation-Id</c> when the caller sent a sane one,
/// otherwise generated. Echoed in the response, pushed into every log line and used as the
/// envelope's <c>traceId</c> and the audit rows' CorrelationId.
/// </summary>
public sealed partial class CorrelationIdMiddleware(RequestDelegate next)
{
    public const string HeaderName = "X-Correlation-Id";

    public async Task InvokeAsync(HttpContext context)
    {
        var incoming = context.Request.Headers[HeaderName].ToString();
        var id = !string.IsNullOrEmpty(incoming) && SafeId().IsMatch(incoming) ? incoming : Guid.NewGuid().ToString("N");
        context.TraceIdentifier = id;
        context.Response.Headers[HeaderName] = id;
        using (LogContext.PushProperty("CorrelationId", id))
        {
            await next(context);
        }
    }

    [GeneratedRegex("^[A-Za-z0-9._-]{8,64}$")]
    private static partial Regex SafeId();
}

/// <summary>Security headers for every response; a strict CSP for the SPA and API.</summary>
public sealed class SecurityHeadersMiddleware(RequestDelegate next)
{
    public Task InvokeAsync(HttpContext context)
    {
        context.Response.OnStarting(() =>
        {
            var headers = context.Response.Headers;
            headers.XContentTypeOptions = "nosniff";
            headers.XFrameOptions = "DENY";
            headers["Referrer-Policy"] = "strict-origin-when-cross-origin";
            headers["Permissions-Policy"] = "camera=(), microphone=(), geolocation=(), payment=(), usb=()";
            headers["Cross-Origin-Opener-Policy"] = "same-origin";

            var path = context.Request.Path;
            if (path.StartsWithSegments("/api") || path.StartsWithSegments("/health"))
            {
                // A private file's endpoint sets its own (FilesController).
                if (string.IsNullOrEmpty(headers.ContentSecurityPolicy))
                {
                    headers.ContentSecurityPolicy = "default-src 'none'; frame-ancestors 'none'";
                }

                headers.CacheControl = "no-store";

                // An API answer opened straight in a browser is saved, never rendered (ASVS 14.4.2);
                // file downloads keep the name they set themselves.
                if (string.IsNullOrEmpty(headers.ContentDisposition)
                    && context.Response.ContentType?.StartsWith("application/json", StringComparison.OrdinalIgnoreCase) == true)
                {
                    headers.ContentDisposition = "attachment; filename=\"api.json\"";
                }
            }
            else if (!path.StartsWithSegments("/scalar") && !path.StartsWithSegments("/openapi"))
            {
                headers.ContentSecurityPolicy =
                    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; " +
                    "font-src 'self' data:; connect-src 'self'; frame-src 'self' blob:; " +
                    "worker-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'";
            }

            return Task.CompletedTask;
        });
        return next(context);
    }
}

/// <summary>
/// <c>/media/{reference}</c>: a clinic's public files — letter-pad pictures, the logo — wherever each is
/// kept (docs/26 §3): this server, the platform's storage, or the clinic's own bucket. The bucket stays
/// private; the file comes through the clinic's own address, so a computer offline or on another network
/// needs nothing new. Only a reference written by the storage itself is read, only the clinic's own
/// files at its address, and never a private one. Cacheable forever: every upload has a new name.
/// </summary>
public sealed class MediaMiddleware(RequestDelegate next)
{
    public async Task InvokeAsync(HttpContext context, MediCore.Infrastructure.Files.ClinicFiles files, MediCore.Application.Common.Abstractions.ITenantContext tenant)
    {
        if (!context.Request.Path.StartsWithSegments("/media", out var rest))
        {
            await next(context);
            return;
        }

        var method = context.Request.Method;
        if ((!HttpMethods.IsGet(method) && !HttpMethods.IsHead(method)) || (tenant.IsMultiTenant && tenant.Clinic is null))
        {
            context.Response.StatusCode = StatusCodes.Status404NotFound;
            return;
        }

        var reference = rest.Value?.TrimStart('/');
        var content = await files.OpenAsync(MediCore.Application.Common.Files.FileVisibility.Public, reference, context.RequestAborted);
        if (content is null)
        {
            context.Response.StatusCode = StatusCodes.Status404NotFound;
            return;
        }

        await using (content.Content)
        {
            // The type the name earned when it was stored — never what a bucket says.
            context.Response.ContentType = MediCore.Application.Common.Files.FileContentTypes.Of(reference!);
            context.Response.Headers.CacheControl = "public, max-age=31536000, immutable";
            if (content.Length is { } length)
            {
                context.Response.ContentLength = length;
            }

            if (!HttpMethods.IsHead(method))
            {
                await content.Content.CopyToAsync(context.Response.Body, context.RequestAborted);
            }
        }
    }
}
