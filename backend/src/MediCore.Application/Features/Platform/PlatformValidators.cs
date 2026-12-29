using MediCore.Domain.Platform;
using FluentValidation;

namespace MediCore.Application.Features.Platform;

public sealed class PlatformLoginRequestValidator : AbstractValidator<PlatformLoginRequest>
{
    public PlatformLoginRequestValidator()
    {
        RuleFor(x => x.Email).NotEmpty().MaximumLength(PlatformUser.EmailMaxLength);
        RuleFor(x => x.Password).NotEmpty().MaximumLength(128);
    }
}

public sealed class PlatformSetupRequestValidator : AbstractValidator<PlatformSetupRequest>
{
    public PlatformSetupRequestValidator()
    {
        RuleFor(x => x.SetupToken).NotEmpty().MaximumLength(2000);
        RuleFor(x => x.Code).NotEmpty().Matches("^[0-9]{6}$").WithMessage("Enter the 6-digit code from the app.");
    }
}

public sealed class PlatformCodeRequestValidator : AbstractValidator<PlatformCodeRequest>
{
    public PlatformCodeRequestValidator()
    {
        RuleFor(x => x.ChallengeToken).NotEmpty().MaximumLength(2000);
        RuleFor(x => x.Code).NotEmpty().Matches("^[0-9]{6}$").WithMessage("Enter the 6-digit code from the app.");
    }
}

public sealed class PlatformChangePasswordRequestValidator : AbstractValidator<PlatformChangePasswordRequest>
{
    public PlatformChangePasswordRequestValidator()
    {
        RuleFor(x => x.CurrentPassword).NotEmpty().MaximumLength(128);
        RuleFor(x => x.NewPassword).NotEmpty().MaximumLength(128);
    }
}

public sealed class NewClinicRequestValidator : AbstractValidator<NewClinicRequest>
{
    public NewClinicRequestValidator()
    {
        RuleFor(x => x.Code).NotEmpty().MaximumLength(ClinicCode.MaxLength);
        RuleFor(x => x.Name).NotEmpty().MaximumLength(Clinic.NameMaxLength);
        RuleFor(x => x.PlanId).GreaterThan(0);
        RuleFor(x => x.TrialDays).InclusiveBetween(0, 90).When(x => x.TrialDays is not null);
        RuleFor(x => x.ContactName).MaximumLength(Clinic.ContactMaxLength);
        RuleFor(x => x.ContactEmail).MaximumLength(Clinic.ContactMaxLength).EmailAddress().When(x => !string.IsNullOrWhiteSpace(x.ContactEmail));
        RuleFor(x => x.ContactPhone).MaximumLength(50);
        RuleFor(x => x.Notes).MaximumLength(Clinic.NotesMaxLength);
    }
}

public sealed class UpdateClinicRequestValidator : AbstractValidator<UpdateClinicRequest>
{
    public UpdateClinicRequestValidator()
    {
        RuleFor(x => x.Name).NotEmpty().MaximumLength(Clinic.NameMaxLength);
        RuleFor(x => x.PlanId).GreaterThan(0);
        RuleFor(x => x.MaxBranches).InclusiveBetween(1, 10_000).When(x => x.MaxBranches is not null);
        RuleFor(x => x.MaxDoctors).InclusiveBetween(1, 10_000).When(x => x.MaxDoctors is not null);
        RuleFor(x => x.MaxUsers).InclusiveBetween(1, 10_000).When(x => x.MaxUsers is not null);
        RuleFor(x => x.ContactName).MaximumLength(Clinic.ContactMaxLength);
        RuleFor(x => x.ContactEmail).MaximumLength(Clinic.ContactMaxLength).EmailAddress().When(x => !string.IsNullOrWhiteSpace(x.ContactEmail));
        RuleFor(x => x.ContactPhone).MaximumLength(50);
        RuleFor(x => x.Notes).MaximumLength(Clinic.NotesMaxLength);
        RuleFor(x => x.RowVersion).NotEmpty();
    }
}

public sealed class ReasonRequestValidator : AbstractValidator<ReasonRequest>
{
    public ReasonRequestValidator()
    {
        RuleFor(x => x.Reason).NotEmpty().MaximumLength(Clinic.ReasonMaxLength);
    }
}

public sealed class SupportSessionRequestValidator : AbstractValidator<SupportSessionRequest>
{
    public SupportSessionRequestValidator()
    {
        RuleFor(x => x.Reason).NotEmpty()
            .Must(reason => reason is null || reason.Trim().Length is >= Domain.Platform.SupportSession.ReasonMinLength and <= Domain.Platform.SupportSession.ReasonMaxLength)
            .WithMessage($"Say why support is needed, in {Domain.Platform.SupportSession.ReasonMinLength} to {Domain.Platform.SupportSession.ReasonMaxLength} characters.");
    }
}

public sealed class SaveEmailSettingsRequestValidator : AbstractValidator<Email.SaveEmailSettingsRequest>
{
    public SaveEmailSettingsRequestValidator()
    {
        RuleFor(x => x.Host).NotEmpty().MaximumLength(EmailSettings.HostMaxLength);
        RuleFor(x => x.Port).InclusiveBetween(1, 65535);
        RuleFor(x => x.Security).IsInEnum();
        RuleFor(x => x.Username).MaximumLength(EmailSettings.AddressMaxLength);
        RuleFor(x => x.Password).MaximumLength(300);
        RuleFor(x => x.FromName).MaximumLength(EmailSettings.NameMaxLength);
        RuleFor(x => x.FromAddress).NotEmpty().EmailAddress().MaximumLength(EmailSettings.AddressMaxLength);
        RuleFor(x => x.AdminAddress).EmailAddress().MaximumLength(EmailSettings.AddressMaxLength)
            .When(x => !string.IsNullOrWhiteSpace(x.AdminAddress));
    }
}

public sealed class SendTestEmailRequestValidator : AbstractValidator<Email.SendTestEmailRequest>
{
    public SendTestEmailRequestValidator() => RuleFor(x => x.To).NotEmpty().EmailAddress().MaximumLength(EmailSettings.AddressMaxLength);
}

public sealed class ExtendTrialRequestValidator : AbstractValidator<ExtendTrialRequest>
{
    public ExtendTrialRequestValidator()
    {
        RuleFor(x => x.Days).InclusiveBetween(1, 90);
    }
}

public sealed class RecordPaymentRequestValidator : AbstractValidator<RecordPaymentRequest>
{
    public RecordPaymentRequestValidator()
    {
        RuleFor(x => x.Amount).GreaterThanOrEqualTo(0).LessThanOrEqualTo(1_000_000);
        RuleFor(x => x.Months).InclusiveBetween(1, ClinicPayment.MaxMonths);
        RuleFor(x => x.Method).IsInEnum();
        RuleFor(x => x.Reference).MaximumLength(ClinicPayment.ReferenceMaxLength);
        RuleFor(x => x.Note).MaximumLength(ClinicPayment.NoteMaxLength);
    }
}

public sealed class PlanRequestValidator : AbstractValidator<PlanRequest>
{
    public PlanRequestValidator()
    {
        RuleFor(x => x.Name).NotEmpty().MaximumLength(Plan.NameMaxLength);
        RuleFor(x => x.MonthlyPrice).GreaterThanOrEqualTo(0).LessThanOrEqualTo(100_000);
        RuleFor(x => x.MaxBranches).InclusiveBetween(1, 10_000).When(x => x.MaxBranches is not null);
        RuleFor(x => x.MaxDoctors).InclusiveBetween(1, 10_000).When(x => x.MaxDoctors is not null);
        RuleFor(x => x.MaxUsers).InclusiveBetween(1, 10_000).When(x => x.MaxUsers is not null);
        RuleFor(x => x.Description).MaximumLength(Plan.DescriptionMaxLength);
    }
}

public sealed class NewPlatformUserRequestValidator : AbstractValidator<NewPlatformUserRequest>
{
    public NewPlatformUserRequestValidator()
    {
        RuleFor(x => x.Email).NotEmpty().MaximumLength(PlatformUser.EmailMaxLength).EmailAddress();
        RuleFor(x => x.FullName).NotEmpty().MaximumLength(PlatformUser.FullNameMaxLength);
    }
}

public sealed class PlatformSettingsDtoValidator : AbstractValidator<PlatformSettingsDto>
{
    public PlatformSettingsDtoValidator()
    {
        RuleFor(x => x.Currency).NotEmpty().Matches("^[A-Za-z]{3}$").WithMessage("A three-letter currency code, such as GBP.");
        RuleFor(x => x.DefaultTrialDays).InclusiveBetween(0, 90);
        RuleFor(x => x.GraceDays).InclusiveBetween(0, 60);
        RuleFor(x => x.ClosedClinicContact).MaximumLength(PlatformSettings.ContactMaxLength);
    }
}

public sealed class ChangePlanRequestValidator : AbstractValidator<ChangePlanRequest>
{
    public ChangePlanRequestValidator()
    {
        RuleFor(x => x.PlanId).GreaterThan(0);
        RuleFor(x => x.Note).MaximumLength(Domain.Platform.PlanChangeRequest.NoteMaxLength);
    }
}

public sealed class ApprovePlanRequestValidator : AbstractValidator<ApprovePlanRequest>
{
    public ApprovePlanRequestValidator() => RuleFor(x => x.Note).MaximumLength(Domain.Platform.PlanChangeRequest.NoteMaxLength);
}

public sealed class ClaimTransferRequestValidator : AbstractValidator<Payments.ClaimTransferRequest>
{
    public ClaimTransferRequestValidator()
    {
        RuleFor(x => x.PlanId).GreaterThan(0);
        RuleFor(x => x.Amount).GreaterThan(0).LessThanOrEqualTo(100_000_000);
        RuleFor(x => x.Months).InclusiveBetween(1, ClinicPayment.MaxMonths);
        RuleFor(x => x.Reference).MaximumLength(PaymentClaim.ReferenceMaxLength);
        RuleFor(x => x.Note).MaximumLength(PaymentClaim.NoteMaxLength);
    }
}

public sealed class SignUpRequestValidator : AbstractValidator<SignUps.SignUpRequest>
{
    public SignUpRequestValidator()
    {
        RuleFor(x => x.Code).NotEmpty().MaximumLength(ClinicCode.MaxLength);
        RuleFor(x => x.BusinessName).NotEmpty().MaximumLength(SignUp.BusinessMaxLength);
        RuleFor(x => x.ContactName).NotEmpty().MaximumLength(SignUp.ContactMaxLength);
        RuleFor(x => x.Email).NotEmpty().EmailAddress().MaximumLength(SignUp.ContactMaxLength);
        RuleFor(x => x.Phone).MaximumLength(50);
        RuleFor(x => x.PlanId).GreaterThan(0).When(x => x.PlanId is not null);
    }
}

public sealed class SaveReceivingAccountRequestValidator : AbstractValidator<Payments.SaveReceivingAccountRequest>
{
    public SaveReceivingAccountRequestValidator()
    {
        RuleFor(x => x.AccountName).NotEmpty().MaximumLength(ReceivingAccount.NameMaxLength);
        RuleFor(x => x.BankName).NotEmpty().MaximumLength(ReceivingAccount.NameMaxLength);
        RuleFor(x => x.AccountNumber).NotEmpty().MaximumLength(ReceivingAccount.NumberMaxLength);
        RuleFor(x => x.Instructions).MaximumLength(ReceivingAccount.InstructionsMaxLength);
    }
}
