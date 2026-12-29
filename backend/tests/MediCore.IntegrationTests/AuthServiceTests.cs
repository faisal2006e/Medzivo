using MediCore.Application.Features.Identity;
using MediCore.Domain.Audit;
using MediCore.Domain.Common;
using MediCore.IntegrationTests.Infrastructure;
using Microsoft.EntityFrameworkCore;

namespace MediCore.IntegrationTests;

public sealed class AuthServiceTests(TestDatabase database)
{
    private const string Password = "Secret-2468";

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private async Task<string> CreateUserAsync(string role = "Receptionist")
    {
        var username = ScopeExtensions.Unique("auth");
        await using var scope = database.Scope();
        var roleId = await scope.Db().Roles.Where(r => r.Name == role).Select(r => r.Id).SingleAsync(Ct);
        await scope.Get<UserService>().CreateAsync(new CreateUserRequest(username, "Auth Test", null, Password, roleId, null, AllBranches: true, BranchIds: [], MustChangePassword: false), Ct);
        return username;
    }

    private async Task<AuthResult> LoginAsync(string username, string password)
    {
        await using var scope = database.Scope(userId: null);
        return await scope.Get<AuthService>().LoginAsync(new LoginRequest(username, password), Ct);
    }

    [Fact]
    public async Task Concurrent_refreshes_with_one_token_let_exactly_one_win_and_then_revoke_the_family()
    {
        var username = await CreateUserAsync();
        var login = await LoginAsync(username, Password);

        var attempts = await Task.WhenAll(Enumerable.Range(0, 4).Select(async _ =>
        {
            await using var scope = database.Scope(userId: null);
            try
            {
                return (Ok: true, Code: (string?)null, Result: await scope.Get<AuthService>().RefreshAsync(login.RefreshToken.Token, Ct));
            }
            catch (AuthenticationFailedException ex)
            {
                return (Ok: false, Code: ex.Code, Result: (AuthResult?)null);
            }
        }));

        attempts.Count(a => a.Ok).ShouldBe(1);
        attempts.Where(a => !a.Ok).ShouldAllBe(a => a.Code == ErrorCodes.SessionRevoked);

        // The losers looked like replays, so even the winner's successor token is dead now.
        var winner = attempts.Single(a => a.Ok).Result!;
        await using var check = database.Scope(userId: null);
        var ex = await Should.ThrowAsync<AuthenticationFailedException>(() => check.Get<AuthService>().RefreshAsync(winner.RefreshToken.Token, Ct));
        ex.Code.ShouldBe(ErrorCodes.SessionRevoked);
    }

    [Fact]
    public async Task Five_wrong_passwords_lock_the_account_even_for_the_right_one()
    {
        var username = await CreateUserAsync();

        for (var i = 0; i < 5; i++)
        {
            (await Should.ThrowAsync<AuthenticationFailedException>(() => LoginAsync(username, "wrong-password"))).Code.ShouldBe(ErrorCodes.InvalidCredentials);
        }

        var locked = await Should.ThrowAsync<AuthenticationFailedException>(() => LoginAsync(username, Password));
        locked.Code.ShouldBe(ErrorCodes.AccountLocked);
        locked.Meta!["lockoutEndAt"].ShouldNotBeNull();

        // A wrong one hears exactly the same, so nobody can go on guessing through the lock.
        var guess = await Should.ThrowAsync<AuthenticationFailedException>(() => LoginAsync(username, "wrong-password"));
        guess.Code.ShouldBe(locked.Code);
        guess.Message.ShouldBe(locked.Message);
        guess.Meta!["lockoutEndAt"].ShouldBe(locked.Meta["lockoutEndAt"]);

        await using var scope = database.Scope();
        var actions = await scope.Db().AuditLogs.Where(a => a.UserName == username).Select(a => a.Action).ToListAsync(Ct);
        actions.Count(a => a == AuditActions.LoginFailed).ShouldBe(7); // five wrong + the two refused while it was locked
        actions.Count(a => a == AuditActions.LockedOut).ShouldBe(1);
    }

    [Fact]
    public async Task An_unknown_user_gets_the_same_answer_as_a_wrong_password()
    {
        var unknown = await Should.ThrowAsync<AuthenticationFailedException>(() => LoginAsync("nobody-" + Guid.NewGuid().ToString("N")[..8], "whatever1"));
        var username = await CreateUserAsync();
        var wrong = await Should.ThrowAsync<AuthenticationFailedException>(() => LoginAsync(username, "whatever1"));

        unknown.Code.ShouldBe(wrong.Code);
        unknown.Message.ShouldBe(wrong.Message);
    }

    [Fact]
    public async Task Sign_out_is_audited_under_the_users_name_although_it_needs_no_access_token()
    {
        var username = await CreateUserAsync();
        var login = await LoginAsync(username, Password);

        await using (var scope = database.Scope(userId: null))
        {
            await scope.Get<AuthService>().LogoutAsync(login.RefreshToken.Token, Ct);
        }

        await using var check = database.Scope();
        var logout = await check.Db().AuditLogs.AsNoTracking().SingleAsync(a => a.Action == AuditActions.Logout && a.UserName == username, Ct);
        logout.UserId.ShouldNotBeNull();
    }

    [Fact]
    public async Task A_successful_login_records_the_sign_in_and_issues_a_refresh_token()
    {
        var username = await CreateUserAsync();
        var result = await LoginAsync(username, Password);

        result.Session.User.Username.ShouldBe(username);
        result.Session.User.Permissions.ShouldContain("Appointment.Manage");
        result.RefreshToken.Token.Length.ShouldBeGreaterThanOrEqualTo(43);

        await using var scope = database.Scope();
        var user = await scope.Db().Users.AsNoTracking().SingleAsync(u => u.Username == username, Ct);
        user.LastLoginAt.ShouldNotBeNull();
        user.FailedLoginCount.ShouldBe(0);
        (await scope.Db().RefreshTokens.CountAsync(t => t.UserId == user.Id && t.RevokedAt == null, Ct)).ShouldBe(1);
        (await scope.Db().AuditLogs.AnyAsync(a => a.UserId == user.Id && a.Action == AuditActions.Login, Ct)).ShouldBeTrue();
    }
}
