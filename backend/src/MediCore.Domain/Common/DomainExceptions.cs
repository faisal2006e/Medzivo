namespace MediCore.Domain.Common;

/// <summary>
/// Base of every expected failure. The API maps each subclass to one HTTP status code; the
/// <see cref="Code"/> is one of <see cref="ErrorCodes"/>. Anything that is not a DomainException
/// is a bug and becomes a 500 with only a trace id.
/// </summary>
public abstract class DomainException : Exception
{
    protected DomainException(
        string code,
        string message,
        IReadOnlyDictionary<string, object?>? meta = null,
        IReadOnlyDictionary<string, string[]>? fields = null)
        : base(message)
    {
        Code = code;
        Meta = meta;
        Fields = fields;
    }

    public string Code { get; }

    /// <summary>Optional structured detail for the client (e.g. the products that are out of stock).</summary>
    public IReadOnlyDictionary<string, object?>? Meta { get; }

    /// <summary>Optional per-field messages (camelCase paths) so a form can highlight the culprit.</summary>
    public IReadOnlyDictionary<string, string[]>? Fields { get; }

    protected static IReadOnlyDictionary<string, string[]> OneField(string field, string message) =>
        new Dictionary<string, string[]>(StringComparer.Ordinal) { [field] = [message] };
}

/// <summary>400 — input failed validation.</summary>
public sealed class ValidationFailedException : DomainException
{
    public ValidationFailedException(IReadOnlyDictionary<string, string[]> fields, string message = "One or more fields are invalid.")
        : base(ErrorCodes.ValidationError, message, fields: fields)
    {
    }

    public ValidationFailedException(string code, string message, IReadOnlyDictionary<string, string[]>? fields = null, IReadOnlyDictionary<string, object?>? meta = null)
        : base(code, message, meta, fields)
    {
    }

    public static ValidationFailedException ForField(string field, string message) =>
        new(OneField(field, message), message);
}

/// <summary>401 — the caller is not (or no longer) authenticated.</summary>
public sealed class AuthenticationFailedException(string code, string message, IReadOnlyDictionary<string, object?>? meta = null)
    : DomainException(code, message, meta);

/// <summary>403 — the caller is authenticated but not allowed to do this.</summary>
public sealed class ForbiddenException : DomainException
{
    public ForbiddenException(string message, IReadOnlyDictionary<string, object?>? meta = null)
        : base(ErrorCodes.Forbidden, message, meta)
    {
    }

    /// <summary>A refusal with its own code, e.g. <see cref="ErrorCodes.ClinicReadOnly"/>.</summary>
    public ForbiddenException(string code, string message, IReadOnlyDictionary<string, object?>? meta)
        : base(code, message, meta)
    {
    }
}

/// <summary>404 — the record does not exist, or is outside the caller's scope.</summary>
public sealed class NotFoundException : DomainException
{
    public NotFoundException(string message)
        : base(ErrorCodes.NotFound, message)
    {
    }

    /// <summary>A 404 with its own code, e.g. <see cref="ErrorCodes.ClinicNotFound"/>.</summary>
    public NotFoundException(string code, string message)
        : base(code, message)
    {
    }

    public static NotFoundException For(string entity, object id) => new($"{entity} {id} was not found.");
}

/// <summary>409 — duplicate, invalid state transition, stale row version or idempotency clash.</summary>
public sealed class ConflictException : DomainException
{
    public ConflictException(string code, string message, IReadOnlyDictionary<string, object?>? meta = null, IReadOnlyDictionary<string, string[]>? fields = null)
        : base(code, message, meta, fields)
    {
    }

    public static ConflictException Duplicate(string field, string message) =>
        new(ErrorCodes.Duplicate, message, fields: OneField(field, message));
}

/// <summary>422 — the request is well-formed but breaks a business rule.</summary>
public sealed class BusinessRuleException(string code, string message, IReadOnlyDictionary<string, object?>? meta = null)
    : DomainException(code, message, meta);

/// <summary>429 — too many attempts; <c>meta.retryAfterSeconds</c> says when to try again.</summary>
public sealed class TooManyRequestsException(string message, int retryAfterSeconds)
    : DomainException(ErrorCodes.RateLimited, message, new Dictionary<string, object?> { ["retryAfterSeconds"] = retryAfterSeconds })
{
    public int RetryAfterSeconds { get; } = retryAfterSeconds;
}
