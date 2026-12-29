using MediCore.Domain.Common;

namespace MediCore.Domain.Clinical;

/// <summary>What the clinic diagnoses from: ICD-10 codes to begin with, and whatever it adds (spec §6).</summary>
[Audited(Module = "Catalogues")]
public class Diagnosis : AuditableEntity<int>, ISoftDelete
{
    private Diagnosis()
    {
    }

    public Diagnosis(string code, string name, string? category)
    {
        IsActive = true;
        Update(code, name, category, true);
    }

    public string Code { get; private set; } = null!;
    public string Name { get; private set; } = null!;
    public string? Category { get; private set; }
    public bool IsActive { get; private set; }
    public bool IsDeleted { get; private set; }
    public DateTime? DeletedAt { get; private set; }
    public int? DeletedBy { get; private set; }

    public void Update(string code, string name, string? category, bool isActive)
    {
        Code = code.Trim();
        Name = name.Trim();
        Category = Text.Clean(category);
        IsActive = isActive;
    }
}

[Audited(Module = "Catalogues")]
public class Medicine : AuditableEntity<int>, ISoftDelete
{
    private Medicine()
    {
    }

    public Medicine(string name, string? genericName, string? strength, string? form, string? route, string? manufacturer) =>
        Update(name, genericName, strength, form, route, manufacturer, true);

    /// <summary>The brand, or the generic name when that is what it is sold as.</summary>
    public string Name { get; private set; } = null!;
    public string? GenericName { get; private set; }
    public string? Strength { get; private set; }
    public string? Form { get; private set; }
    public string? Route { get; private set; }
    public string? Manufacturer { get; private set; }
    public bool IsActive { get; private set; }
    public bool IsDeleted { get; private set; }
    public DateTime? DeletedAt { get; private set; }
    public int? DeletedBy { get; private set; }

    public void Update(string name, string? genericName, string? strength, string? form, string? route, string? manufacturer, bool isActive)
    {
        Name = name.Trim();
        GenericName = Text.Clean(genericName);
        Strength = Text.Clean(strength);
        Form = Text.Clean(form);
        Route = Text.Clean(route);
        Manufacturer = Text.Clean(manufacturer);
        IsActive = isActive;
    }
}

[Audited(Module = "Catalogues")]
public class LabTest : AuditableEntity<int>, ISoftDelete
{
    private LabTest()
    {
    }

    public LabTest(string code, string name, string? category, string? sample, string? unit, decimal? low, decimal? high) =>
        Update(code, name, category, sample, unit, low, high, null, true);

    public string Code { get; private set; } = null!;
    public string Name { get; private set; } = null!;
    public string? Category { get; private set; }
    public string? Sample { get; private set; }
    public string? Unit { get; private set; }
    public decimal? RangeLow { get; private set; }
    public decimal? RangeHigh { get; private set; }

    /// <summary>A range that is words, not two numbers: "Negative", "By age".</summary>
    public string? RangeText { get; private set; }
    public bool IsActive { get; private set; }
    public bool IsDeleted { get; private set; }
    public DateTime? DeletedAt { get; private set; }
    public int? DeletedBy { get; private set; }

    public void Update(string code, string name, string? category, string? sample, string? unit, decimal? low, decimal? high, string? rangeText, bool isActive)
    {
        if (low is { } a && high is { } b && b < a)
        {
            throw ValidationFailedException.ForField("rangeHigh", "The top of the range is below the bottom.");
        }

        Code = code.Trim();
        Name = name.Trim();
        Category = Text.Clean(category);
        Sample = Text.Clean(sample);
        Unit = Text.Clean(unit);
        RangeLow = low;
        RangeHigh = high;
        RangeText = Text.Clean(rangeText);
        IsActive = isActive;
    }
}

public enum ClinicalTemplateKind : byte { Consultation = 1, FollowUp = 2, Nursing = 3, Procedure = 4 }

/// <summary>Extra fields a kind of visit asks for (spec §11), offered only to the speciality it names.</summary>
[Audited(Module = "Clinical templates")]
public class ClinicalTemplate : AuditableEntity<int>, ISoftDelete
{
    private ClinicalTemplate()
    {
    }

    public ClinicalTemplate(string name, ClinicalTemplateKind kind, string? speciality, string fields) => Update(name, kind, speciality, fields, true);

    public string Name { get; private set; } = null!;
    public ClinicalTemplateKind Kind { get; private set; }
    public string? Speciality { get; private set; }

    /// <summary>JSON: sections and their fields, each with whether it must be filled in before signing.</summary>
    public string Fields { get; private set; } = "[]";
    public bool IsActive { get; private set; }
    public bool IsDeleted { get; private set; }
    public DateTime? DeletedAt { get; private set; }
    public int? DeletedBy { get; private set; }

    public void Update(string name, ClinicalTemplateKind kind, string? speciality, string fields, bool isActive)
    {
        Name = name.Trim();
        Kind = kind;
        Speciality = Text.Clean(speciality);
        Fields = fields;
        IsActive = isActive;
    }
}

/// <summary>Medicines a doctor often prescribes together. It fills in a draft; it never prescribes.</summary>
[Audited(Module = "Prescriptions")]
public class PrescriptionTemplate : AuditableEntity<int>, ISoftDelete
{
    private PrescriptionTemplate()
    {
    }

    public PrescriptionTemplate(string name, int? doctorId, string items) => Update(name, doctorId, items);

    public string Name { get; private set; } = null!;

    /// <summary>Null: every doctor here may use it.</summary>
    public int? DoctorId { get; private set; }
    public string Items { get; private set; } = "[]";
    public bool IsDeleted { get; private set; }
    public DateTime? DeletedAt { get; private set; }
    public int? DeletedBy { get; private set; }

    public void Update(string name, int? doctorId, string items)
    {
        Name = name.Trim();
        DoctorId = doctorId;
        Items = items;
    }
}
