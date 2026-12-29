using MediCore.Application.Features.Email;
using MediCore.Domain.Common;
using MediCore.Domain.Email;

namespace MediCore.Application.Tests.Email;

/// <summary>
/// The emails a clinic designs (docs/33).
///
/// <para>
/// Two things are being proved. That what arrives is what was designed — the merge fields filled in,
/// the rows in a table, the same words in the plain-text part. And that nothing a person types can
/// become something else: not markup, not a script, not a link that runs one.
/// </para>
/// </summary>
public sealed class EmailTemplateTests
{
    private static EmailTemplateBody Body(params EmailBlock[] blocks) => new()
    {
        Subject = "{{clinic.name}} — {{report.name}}",
        Blocks = blocks,
    };

    private static EmailContent Sample() => EmailTemplateService.Sample(EmailTemplateKind.Report, new DateTime(2026, 10, 7, 9, 0, 0, DateTimeKind.Utc));

    [Fact]
    public void A_template_is_filled_in_with_what_the_message_knows()
    {
        var (subject, html, text) = EmailRenderer.Render(
            Body(
                new EmailBlock { Kind = EmailBlockKinds.Heading, Text = "What happened: {{schedule.name}}" },
                new EmailBlock { Kind = EmailBlockKinds.Text, Text = "It covers {{report.period}} in {{report.rows}} rows." },
                new EmailBlock { Kind = EmailBlockKinds.Lines }),
            Sample());

        subject.ShouldBe("Greenfield Clinic — Consultations by day");
        html.ShouldContain("What happened: Daily activity");
        html.ShouldContain("It covers 1 to 7 October 2026 in 14 rows.");
        // The lines are a table, and the figures in it are set to the right.
        html.ShouldContain("05/10/2026");
        html.ShouldContain("text-align:right");
        // And the same message is there for a reader whose client shows no HTML.
        text.ShouldContain("What happened: Daily activity");
        text.ShouldContain("05/10/2026");
    }

    [Fact]
    public void A_name_nothing_fills_becomes_nothing_rather_than_braces_in_an_inbox()
    {
        var (_, html, _) = EmailRenderer.Render(
            new EmailTemplateBody
            {
                Subject = "Hello",
                Blocks = [new EmailBlock { Kind = EmailBlockKinds.Text, Text = "Hello {{patient.name}}{{nobody.knows}}." }],
            },
            new EmailContent { Fields = new Dictionary<string, string> { ["patient.name"] = "Rahat" } });

        html.ShouldContain("Hello Rahat.");
        html.ShouldNotContain("{{");
    }

    [Fact]
    public void Nothing_a_person_types_arrives_as_markup()
    {
        var (subject, html, _) = EmailRenderer.Render(
            new EmailTemplateBody
            {
                Subject = "<script>alert(1)</script>",
                Blocks = [new EmailBlock { Kind = EmailBlockKinds.Heading, Text = "<b>bold</b> & <img onerror=x>" }],
            },
            new EmailContent());

        subject.ShouldBe("<script>alert(1)</script>");
        html.ShouldNotContain("<script>");
        html.ShouldNotContain("<b>bold");
        html.ShouldContain("&lt;b&gt;bold&lt;/b&gt; &amp; &lt;img onerror=x&gt;");
    }

    [Fact]
    public void A_link_that_runs_something_is_refused_where_it_is_written()
    {
        var problem = Should.Throw<ValidationFailedException>(() => EmailTemplateService.Checked(
            EmailTemplateKind.Report,
            Body(new EmailBlock { Kind = EmailBlockKinds.Button, Text = "Pay", Url = "javascript:alert(1)" })));
        problem.Message.ShouldContain("http://");

        // A picture that is really a payload, likewise.
        Should.Throw<ValidationFailedException>(() => EmailTemplateService.Checked(
            EmailTemplateKind.Report,
            Body(new EmailBlock { Kind = EmailBlockKinds.Image, Url = "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=" })));

        // An ordinary link is fine.
        EmailTemplateService.Checked(
            EmailTemplateKind.Report,
            Body(new EmailBlock { Kind = EmailBlockKinds.Button, Text = "Pay", Url = "https://greenfield.example/pay" }));
    }

    [Fact]
    public void A_template_cannot_ask_for_something_its_kind_does_not_know()
    {
        // A scheduled report knows about the report, and about no patient.
        var problem = Should.Throw<ValidationFailedException>(() => EmailTemplateService.Checked(
            EmailTemplateKind.Report,
            new EmailTemplateBody
            {
                Subject = "Your report",
                Blocks = [new EmailBlock { Kind = EmailBlockKinds.Text, Text = "Dear {{patient.name}}" }],
            }));
        problem.Message.ShouldContain("patient.name");

        // And a block kind nobody declared is not something an email can hold.
        Should.Throw<ValidationFailedException>(() => EmailTemplateService.Checked(
            EmailTemplateKind.Report,
            new EmailTemplateBody { Subject = "x", Blocks = [new EmailBlock { Kind = "iframe" }] }));
    }

    [Fact]
    public void A_clinic_that_has_designed_nothing_still_gets_a_message()
    {
        var content = Sample();
        var (_, html, text) = EmailRenderer.Render(new EmailTemplateBody { Subject = "Invoice", Blocks = [] }, content);

        // The plain built-in layout: the clinic's name, the figures, the lines.
        html.ShouldContain("Greenfield Clinic");
        html.ShouldContain("Not signed");
        html.ShouldContain("06/10/2026");
        text.ShouldContain("06/10/2026");
    }

    [Fact]
    public void Every_kind_offers_the_names_that_make_sense_for_it()
    {
        var report = MergeFields.For(EmailTemplateKind.Report).Select(field => field.Name).ToList();
        report.ShouldContain("clinic.name");
        report.ShouldContain("report.period");
        report.ShouldNotContain("patient.name");

        // Every field carries an example, which is what the designer's preview is filled with.
        MergeFields.For(EmailTemplateKind.Report).ShouldAllBe(field => field.Example.Length > 0);
    }
}
