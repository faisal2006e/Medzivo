namespace MediCore.Application.Common.Security;

/// <summary>
/// Passwords that turn up at the top of every breach list and still pass the letter-and-digit
/// rules (ASVS 2.1.7, checked locally so no password ever leaves the server). Compared without
/// regard to case. Refused whenever a password is set — by an administrator or by its owner —
/// never at sign-in, so nobody is locked out by a list that grows.
/// </summary>
public static class CommonPasswords
{
    private static readonly HashSet<string> List = new(StringComparer.OrdinalIgnoreCase)
    {
        // "password" and friends
        "password1", "password12", "password123", "password1234", "password12345", "1password", "passw0rd", "p@ssw0rd",
        "p@ssword1", "p@ssword123", "pa55word", "pa55w0rd", "pass1234", "pass12345", "pass123456", "mypassword1",
        "password01", "password2", "password3", "password7", "password9", "password99", "password2024", "password2025",
        "password2026", "newpassword1", "passport1",

        // keyboard walks
        "qwerty12", "qwerty123", "qwerty1234", "qwerty12345", "qwerty123456", "qwertyuiop1", "qwertyui1", "1qaz2wsx",
        "1q2w3e4r", "1q2w3e4r5t", "1q2w3e4r5t6y", "q1w2e3r4", "q1w2e3r4t5", "zaq12wsx", "zaq1zaq1", "1qazxsw2",
        "qazwsx123", "qwe12345", "123qweasd", "qweasd123", "qweasdzxc1", "asdf1234", "asdfgh12", "asdfghjk1",
        "zxcvbn12", "zxcvbnm1", "zxcvbnm123", "1234qwer", "12qwaszx", "123qwe123", "a1s2d3f4",

        // letters and counting
        "abc12345", "abcd1234", "abcde12345", "abc123456", "abc1234567", "a1b2c3d4", "a1b2c3d4e5", "aa123456",
        "aaa11111", "a12345678", "a123456789", "12345678a", "123456789a", "1234567a", "123456abc", "123abc123",
        "abc123abc", "111111aa", "11111111a", "1234567890a", "q12345678", "z12345678", "x12345678",

        // words people reach for
        "iloveyou1", "iloveyou2", "iloveyou12", "iloveyou123", "iloveu123", "loveyou1", "welcome1", "welcome12",
        "welcome123", "welcome1234", "letmein1", "letmein12", "letmein123", "trustno1", "whatever1", "changeme1",
        "changeme12", "changeme123", "default1", "default123", "secret12", "secret1234", "sunshine1", "princess1",
        "shadow123", "master12", "master123", "monkey12", "monkey123", "dragon12", "dragon123", "freedom1",
        "computer1", "internet1", "hello1234", "hello12345", "goodluck1", "blessed1", "jesus123", "god12345",
        "football1", "football12", "football123", "baseball1", "soccer123", "basketball1", "hockey123", "cricket123",
        "superman1", "superman123", "batman123", "spiderman1", "pokemon123", "starwars1", "michael1", "charlie1",
        "jordan23", "samsung1", "samsung123", "google123", "facebook1", "iphone123",

        // work and this kind of system
        "admin123", "admin1234", "admin12345", "admin123456", "admin@123", "admin@1234", "administrator1", "root1234",
        "user1234", "user12345", "test1234", "test12345", "testing123", "guest123", "demo1234", "company1",
        "company123", "business1", "office123", "clinic1234", "clinic12345", "store123", "store1234", "cashier1",
        "cashier123", "manager1", "manager123", "pos12345", "medicore1", "medicore123", "medicore2025", "medicore2026",

        // seasons, months and places with a year or a number
        "summer2023", "summer2024", "summer2025", "summer2026", "winter2023", "winter2024", "winter2025", "winter2026",
        "spring2024", "spring2025", "spring2026", "autumn2024", "autumn2025", "autumn2026", "january1", "december1",
        "london123", "london2024", "london2025", "manchester1", "liverpool1", "arsenal1", "arsenal123", "chelsea1",
        "chelsea123", "pakistan1", "pakistan123", "lahore123", "karachi123", "islamabad1", "india123", "dubai123",
    };

    public static bool Contains(string password) => List.Contains(password.Trim());
}
