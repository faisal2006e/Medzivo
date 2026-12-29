using FluentValidation;

namespace MediCore.Application.Features.Identity;

public sealed class LoginRequestValidator : AbstractValidator<LoginRequest>
{
    public LoginRequestValidator()
    {
        RuleFor(x => x.Username).NotEmpty().MaximumLength(Domain.Identity.User.UsernameMaxLength);
        RuleFor(x => x.Password).NotEmpty().MaximumLength(128);
        RuleFor(x => x.Code).MaximumLength(10);
    }
}

public sealed class ChangePasswordRequestValidator : AbstractValidator<ChangePasswordRequest>
{
    public ChangePasswordRequestValidator()
    {
        RuleFor(x => x.CurrentPassword).NotEmpty().MaximumLength(128);
        RuleFor(x => x.NewPassword).NotEmpty().MaximumLength(128);
    }
}

public sealed class MfaCodeRequestValidator : AbstractValidator<MfaCodeRequest>
{
    public MfaCodeRequestValidator() => RuleFor(x => x.Code).NotEmpty().MaximumLength(10);
}

public sealed class MfaRemoveRequestValidator : AbstractValidator<MfaRemoveRequest>
{
    public MfaRemoveRequestValidator() => RuleFor(x => x.Password).NotEmpty().MaximumLength(128);
}
