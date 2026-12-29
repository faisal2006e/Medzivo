using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace MediCore.Infrastructure.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class PrescriptionUrdu : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "NotesUrdu",
                table: "Prescriptions",
                type: "citext",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "InstructionsUrdu",
                table: "PrescriptionItems",
                type: "citext",
                nullable: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "NotesUrdu",
                table: "Prescriptions");

            migrationBuilder.DropColumn(
                name: "InstructionsUrdu",
                table: "PrescriptionItems");
        }
    }
}
