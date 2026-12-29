using System.Globalization;
using System.Linq.Expressions;
using System.Reflection;
using MediCore.Domain.Common;

namespace MediCore.Application.Features.Reports.Builder;

/// <summary>
/// A column worked out from other columns (docs/32 §2): <c>quantity * unitPrice</c>,
/// <c>(retailPrice - averageCost) / retailPrice * 100</c>.
///
/// <para>
/// Deliberately the smallest language that is worth having: the source's own number fields,
/// numbers, the four operations, brackets and a minus sign. No function calls, no names it has not
/// been handed, no text. It compiles to an expression tree over the row — so EF Core turns it into
/// the same parameterised SQL any other column gets, and nothing a person types ever reaches the
/// database as text.
/// </para>
///
/// <para>
/// Everything is <see cref="decimal"/>?, as the columns are: a null stays null through the
/// arithmetic, exactly as it would in SQL, and <b>dividing by zero answers nothing rather than
/// failing</b> — a margin on a free item is not an error that should take the whole report down.
/// </para>
/// </summary>
public static class ReportFormula
{
    public const int MaxLength = 200;

    /// <summary>The names used, in the order they appear — for checking them against the source.</summary>
    public static IReadOnlyList<string> FieldsUsed(string formula)
    {
        var names = new List<string>();
        foreach (var token in Tokenise(formula))
        {
            if (token.Kind == TokenKind.Name && !names.Contains(token.Text, StringComparer.Ordinal))
            {
                names.Add(token.Text);
            }
        }

        return names;
    }

    /// <summary>
    /// Compiles it over <paramref name="row"/>. <paramref name="fields"/> maps a field key to the
    /// row's property; anything else in the formula is a mistake the caller is told about.
    /// </summary>
    public static Expression Build(string formula, ParameterExpression row, IReadOnlyDictionary<string, PropertyInfo> fields)
    {
        var tokens = Tokenise(formula);
        var reader = new Reader(tokens, row, fields);
        var body = reader.Sum();
        reader.ExpectEnd();
        return body;
    }

    /* ── The tokens ──────────────────────────────────────────────────────── */

    private enum TokenKind
    {
        Name,
        Number,
        Operator,
        Open,
        Close,
    }

    private readonly record struct Token(TokenKind Kind, string Text);

    private static List<Token> Tokenise(string formula)
    {
        if (string.IsNullOrWhiteSpace(formula))
        {
            throw Problem("A worked-out column needs a sum in it.");
        }

        if (formula.Length > MaxLength)
        {
            throw Problem($"A worked-out column is at most {MaxLength} characters.");
        }

        var tokens = new List<Token>();
        var index = 0;
        while (index < formula.Length)
        {
            var character = formula[index];
            if (char.IsWhiteSpace(character))
            {
                index++;
            }
            else if (char.IsLetter(character) || character == '_')
            {
                var start = index;
                while (index < formula.Length && (char.IsLetterOrDigit(formula[index]) || formula[index] == '_'))
                {
                    index++;
                }

                tokens.Add(new Token(TokenKind.Name, formula[start..index]));
            }
            else if (char.IsDigit(character) || character == '.')
            {
                var start = index;
                while (index < formula.Length && (char.IsDigit(formula[index]) || formula[index] == '.'))
                {
                    index++;
                }

                tokens.Add(new Token(TokenKind.Number, formula[start..index]));
            }
            else if (character is '+' or '-' or '*' or '/')
            {
                tokens.Add(new Token(TokenKind.Operator, character.ToString()));
                index++;
            }
            else if (character == '(')
            {
                tokens.Add(new Token(TokenKind.Open, "("));
                index++;
            }
            else if (character == ')')
            {
                tokens.Add(new Token(TokenKind.Close, ")"));
                index++;
            }
            else
            {
                throw Problem($"“{character}” is not something a worked-out column can contain.");
            }
        }

        return tokens;
    }

    /* ── The reader ──────────────────────────────────────────────────────── */

    private sealed class Reader(List<Token> tokens, ParameterExpression row, IReadOnlyDictionary<string, PropertyInfo> fields)
    {
        private static readonly Type Money = typeof(decimal?);

        private int _at;

        private Token? Peek => _at < tokens.Count ? tokens[_at] : null;

        public void ExpectEnd()
        {
            if (Peek is { } left)
            {
                throw Problem($"“{left.Text}” is one thing too many in a worked-out column.");
            }
        }

        /// <summary>term (('+' | '-') term)*</summary>
        public Expression Sum()
        {
            var left = Product();
            while (Peek is { Kind: TokenKind.Operator, Text: "+" or "-" } op)
            {
                _at++;
                var right = Product();
                left = op.Text == "+" ? Expression.Add(left, right) : Expression.Subtract(left, right);
            }

            return left;
        }

        /// <summary>unary (('*' | '/') unary)*</summary>
        private Expression Product()
        {
            var left = Unary();
            while (Peek is { Kind: TokenKind.Operator, Text: "*" or "/" } op)
            {
                _at++;
                var right = Unary();
                left = op.Text == "*" ? Expression.Multiply(left, right) : Divide(left, right);
            }

            return left;
        }

        /// <summary>Nothing divided by nothing: a zero on the bottom answers null, never an error.</summary>
        private static Expression Divide(Expression left, Expression right) =>
            Expression.Condition(
                Expression.Equal(right, Expression.Constant(0m, Money)),
                Expression.Constant(null, Money),
                Expression.Divide(left, right),
                Money);

        private Expression Unary()
        {
            if (Peek is { Kind: TokenKind.Operator, Text: "-" })
            {
                _at++;
                return Expression.Negate(Unary());
            }

            if (Peek is { Kind: TokenKind.Operator, Text: "+" })
            {
                _at++;
                return Unary();
            }

            return Factor();
        }

        private Expression Factor()
        {
            if (Peek is not { } token)
            {
                throw Problem("A worked-out column stops in the middle of a sum.");
            }

            switch (token.Kind)
            {
                case TokenKind.Open:
                    _at++;
                    var inner = Sum();
                    if (Peek is not { Kind: TokenKind.Close })
                    {
                        throw Problem("A bracket is not closed.");
                    }

                    _at++;
                    return inner;

                case TokenKind.Number:
                    _at++;
                    return decimal.TryParse(token.Text, NumberStyles.Number, CultureInfo.InvariantCulture, out var value)
                        ? Expression.Constant(value, Money)
                        : throw Problem($"“{token.Text}” is not a number.");

                case TokenKind.Name:
                    _at++;
                    return Field(token.Text);

                default:
                    throw Problem($"“{token.Text}” is not where a value should be.");
            }
        }

        /// <summary>A field of the row, as a number — which is the only thing arithmetic can be done to.</summary>
        private Expression Field(string name)
        {
            if (!fields.TryGetValue(name, out var property))
            {
                throw Problem($"“{name}” is not a field of this report's source.");
            }

            var member = Expression.Property(row, property);
            var type = Nullable.GetUnderlyingType(property.PropertyType) ?? property.PropertyType;
            if (type != typeof(decimal) && type != typeof(int) && type != typeof(long) && type != typeof(double))
            {
                throw Problem($"“{name}” is not a number, so it cannot be worked out with.");
            }

            return Expression.Convert(member, Money);
        }
    }

    private static ValidationFailedException Problem(string message) =>
        ValidationFailedException.ForField("formula", message);
}
