using MediCore.Domain.Common;
using FluentValidation;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Filters;

namespace MediCore.Api.Envelope;

/// <summary>Wraps every object result in the envelope; results that already are envelopes pass through.</summary>
public sealed class EnvelopeResultFilter : IAsyncAlwaysRunResultFilter
{
    public Task OnResultExecutionAsync(ResultExecutingContext context, ResultExecutionDelegate next)
    {
        if (context.Result is ObjectResult objectResult && !ApiResponse.IsEnvelope(objectResult.Value))
        {
            var status = objectResult.StatusCode ?? StatusCodes.Status200OK;
            objectResult.Value = ApiResponse.Ok(objectResult.Value, status);
            objectResult.DeclaredType = null;
            objectResult.StatusCode = status;
        }

        return next();
    }
}

/// <summary>
/// Runs the FluentValidation validator registered for each action argument, so every request
/// body is validated server-side regardless of what the client checked.
/// </summary>
public sealed class ValidationFilter(IServiceProvider services) : IAsyncActionFilter
{
    public async Task OnActionExecutionAsync(ActionExecutingContext context, ActionExecutionDelegate next)
    {
        var failures = new Dictionary<string, List<string>>(StringComparer.Ordinal);
        foreach (var argument in context.ActionArguments.Values)
        {
            if (argument is null || services.GetService(typeof(IValidator<>).MakeGenericType(argument.GetType())) is not IValidator validator)
            {
                continue;
            }

            var result = await validator.ValidateAsync(new ValidationContext<object>(argument), context.HttpContext.RequestAborted);
            foreach (var error in result.Errors)
            {
                var field = ErrorResponses.FieldName(error.PropertyName);
                if (!failures.TryGetValue(field, out var messages))
                {
                    failures[field] = messages = [];
                }

                messages.Add(error.ErrorMessage);
            }
        }

        if (failures.Count > 0)
        {
            throw new ValidationFailedException(failures.ToDictionary(f => f.Key, f => f.Value.ToArray(), StringComparer.Ordinal));
        }

        await next();
    }
}
