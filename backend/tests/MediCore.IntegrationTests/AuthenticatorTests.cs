using System.Security.Cryptography;
using System.Text;
using MediCore.Infrastructure.Identity;
using Microsoft.Extensions.Options;

namespace MediCore.IntegrationTests;

/// <summary>The admin portal's authenticator codes (RFC 6238) and how their secrets are kept (docs/20 §8).</summary>
public sealed class AuthenticatorTests
{
    private static readonly byte[] RfcSecret = Encoding.ASCII.GetBytes("12345678901234567890");

    private static AuthenticatorService Service(string key = "authenticator-tests-signing-key-0123456789abcdef") =>
        new(Options.Create(new JwtOptions { SigningKey = key }));

    /// <summary>RFC 6238 appendix B (SHA-1); an app shows the last 6 of those 8 digits.</summary>
    [Theory]
    [InlineData(59L, "287082")]
    [InlineData(1111111109L, "081804")]
    [InlineData(1111111111L, "050471")]
    [InlineData(1234567890L, "005924")]
    [InlineData(2000000000L, "279037")]
    [InlineData(20000000000L, "353130")]
    public void Codes_match_the_rfc_test_vectors(long unixSeconds, string expected) =>
        AuthenticatorService.Code(RfcSecret, unixSeconds / AuthenticatorService.StepSeconds).ShouldBe(expected);

    [Fact]
    public void Secrets_are_base32_as_the_apps_take_them()
    {
        AuthenticatorService.Base32Encode(RfcSecret).ShouldBe("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
        AuthenticatorService.Base32Decode("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ").ShouldBe(RfcSecret);
        Should.Throw<FormatException>(() => AuthenticatorService.Base32Decode("not base32!"));

        var secret = Service().NewSecret();
        secret.Length.ShouldBe(32);
        AuthenticatorService.Base32Decode(secret).Length.ShouldBe(20);
    }

    [Fact]
    public void A_code_is_accepted_one_step_either_side_of_now_and_never_twice()
    {
        var service = Service();
        var secret = AuthenticatorService.Base32Encode(RfcSecret);
        var now = DateTimeOffset.FromUnixTimeSeconds(1_700_000_010).UtcDateTime;
        var step = 1_700_000_010L / 30;
        string At(long s) => AuthenticatorService.Code(RfcSecret, s);

        service.Verify(secret, At(step), now, 0).ShouldBe(step);
        service.Verify(secret, At(step - 1), now, 0).ShouldBe(step - 1);
        service.Verify(secret, At(step + 1), now, 0).ShouldBe(step + 1);
        service.Verify(secret, At(step + 2), now, 0).ShouldBeNull();
        service.Verify(secret, At(step - 2), now, 0).ShouldBeNull();

        // The step already used — and anything older — is refused: a code works once.
        service.Verify(secret, At(step), now, step).ShouldBeNull();
        service.Verify(secret, At(step + 1), now, step).ShouldBe(step + 1);

        service.Verify(secret, "12345", now, 0).ShouldBeNull();
        service.Verify(secret, "12345a", now, 0).ShouldBeNull();
    }

    [Fact]
    public void A_stored_secret_is_encrypted_and_only_this_key_opens_it()
    {
        var service = Service();
        var secret = service.NewSecret();
        var stored = service.Protect(secret);

        stored.ShouldNotContain(secret);
        service.Protect(secret).ShouldNotBe(stored);
        service.Unprotect(stored).ShouldBe(secret);
        Should.Throw<CryptographicException>(() => Service("another-signing-key-for-the-other-installation-0123").Unprotect(stored));
    }

    [Fact]
    public void The_qr_code_carries_a_standard_otpauth_address() =>
        Service().OtpAuthUri("ABCDEFGH", "owner@medicore.local")
            .ShouldBe("otpauth://totp/Medzivo:owner%40medicore.local?secret=ABCDEFGH&issuer=Medzivo&algorithm=SHA1&digits=6&period=30");
}
