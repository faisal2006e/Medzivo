using MediCore.Application.Features.LetterPads;
using MediCore.Domain.Clinical;

namespace MediCore.Infrastructure.Persistence.Seed;

/// <summary>
/// Starting catalogues, each written once into an empty table and the clinic's own from then on. The
/// diagnoses are common ICD-10 codes; reference ranges are ordinary adult ones for the clinic's
/// laboratory to confirm against its own methods before it relies on them.
/// </summary>
internal static class ClinicalSeed
{
    private const string Icd = """
        A09|Infectious gastroenteritis and colitis, unspecified|Infectious
        A01.0|Typhoid fever|Infectious
        A15.0|Tuberculosis of lung|Infectious
        A90|Dengue fever|Infectious
        A49.9|Bacterial infection, unspecified|Infectious
        B01.9|Varicella without complication|Infectious
        B02.9|Zoster without complications|Infectious
        B15.9|Hepatitis A without hepatic coma|Infectious
        B18.1|Chronic viral hepatitis B|Infectious
        B18.2|Chronic viral hepatitis C|Infectious
        B34.9|Viral infection, unspecified|Infectious
        B35.4|Tinea corporis|Infectious
        B37.0|Candidal stomatitis|Infectious
        B50.9|Plasmodium falciparum malaria, unspecified|Infectious
        B54|Unspecified malaria|Infectious
        B82.9|Intestinal parasitism, unspecified|Infectious
        B86|Scabies|Infectious
        D50.9|Iron deficiency anaemia, unspecified|Blood
        D51.9|Vitamin B12 deficiency anaemia, unspecified|Blood
        D64.9|Anaemia, unspecified|Blood
        E03.9|Hypothyroidism, unspecified|Endocrine
        E05.9|Thyrotoxicosis, unspecified|Endocrine
        E10.9|Type 1 diabetes mellitus without complications|Endocrine
        E11.9|Type 2 diabetes mellitus without complications|Endocrine
        E55.9|Vitamin D deficiency, unspecified|Endocrine
        E66.9|Obesity, unspecified|Endocrine
        E78.5|Hyperlipidaemia, unspecified|Endocrine
        E86|Volume depletion|Endocrine
        F32.9|Depressive episode, unspecified|Mental health
        F41.1|Generalized anxiety disorder|Mental health
        F41.9|Anxiety disorder, unspecified|Mental health
        F51.0|Nonorganic insomnia|Mental health
        G40.9|Epilepsy, unspecified|Nervous system
        G43.9|Migraine, unspecified|Nervous system
        G44.2|Tension-type headache|Nervous system
        G47.0|Disorders of initiating and maintaining sleep|Nervous system
        G56.0|Carpal tunnel syndrome|Nervous system
        H00.0|Hordeolum and other deep inflammation of eyelid|Eye and ear
        H10.9|Conjunctivitis, unspecified|Eye and ear
        H52.1|Myopia|Eye and ear
        H60.9|Otitis externa, unspecified|Eye and ear
        H61.2|Impacted cerumen|Eye and ear
        H66.9|Otitis media, unspecified|Eye and ear
        I10|Essential (primary) hypertension|Circulatory
        I20.9|Angina pectoris, unspecified|Circulatory
        I21.9|Acute myocardial infarction, unspecified|Circulatory
        I25.9|Chronic ischaemic heart disease, unspecified|Circulatory
        I48|Atrial fibrillation and flutter|Circulatory
        I50.9|Heart failure, unspecified|Circulatory
        I63.9|Cerebral infarction, unspecified|Circulatory
        I83.9|Varicose veins of lower extremities|Circulatory
        I84.9|Unspecified haemorrhoids without complication|Circulatory
        I95.9|Hypotension, unspecified|Circulatory
        J00|Acute nasopharyngitis (common cold)|Respiratory
        J01.9|Acute sinusitis, unspecified|Respiratory
        J02.9|Acute pharyngitis, unspecified|Respiratory
        J03.9|Acute tonsillitis, unspecified|Respiratory
        J06.9|Acute upper respiratory infection, unspecified|Respiratory
        J11.1|Influenza with other respiratory manifestations, virus not identified|Respiratory
        J18.9|Pneumonia, unspecified|Respiratory
        J20.9|Acute bronchitis, unspecified|Respiratory
        J30.4|Allergic rhinitis, unspecified|Respiratory
        J44.9|Chronic obstructive pulmonary disease, unspecified|Respiratory
        J45.9|Asthma, unspecified|Respiratory
        K02.9|Dental caries, unspecified|Digestive
        K04.7|Periapical abscess without sinus|Digestive
        K05.1|Chronic gingivitis|Digestive
        K21.9|Gastro-oesophageal reflux disease without oesophagitis|Digestive
        K25.9|Gastric ulcer, unspecified|Digestive
        K29.7|Gastritis, unspecified|Digestive
        K30|Dyspepsia|Digestive
        K35.9|Acute appendicitis, unspecified|Digestive
        K40.9|Inguinal hernia without obstruction or gangrene|Digestive
        K58.9|Irritable bowel syndrome without diarrhoea|Digestive
        K59.0|Constipation|Digestive
        K76.0|Fatty (change of) liver, not elsewhere classified|Digestive
        K80.2|Calculus of gallbladder without cholecystitis|Digestive
        L02.9|Cutaneous abscess, unspecified|Skin
        L03.9|Cellulitis, unspecified|Skin
        L20.9|Atopic dermatitis, unspecified|Skin
        L23.9|Allergic contact dermatitis, unspecified cause|Skin
        L40.9|Psoriasis, unspecified|Skin
        L50.9|Urticaria, unspecified|Skin
        L70.0|Acne vulgaris|Skin
        M10.9|Gout, unspecified|Musculoskeletal
        M17.9|Gonarthrosis, unspecified|Musculoskeletal
        M25.5|Pain in joint|Musculoskeletal
        M54.2|Cervicalgia|Musculoskeletal
        M54.5|Low back pain|Musculoskeletal
        M75.0|Adhesive capsulitis of shoulder|Musculoskeletal
        M79.1|Myalgia|Musculoskeletal
        M81.9|Osteoporosis, unspecified|Musculoskeletal
        N18.9|Chronic kidney disease, unspecified|Genitourinary
        N20.0|Calculus of kidney|Genitourinary
        N30.0|Acute cystitis|Genitourinary
        N39.0|Urinary tract infection, site not specified|Genitourinary
        N40|Hyperplasia of prostate|Genitourinary
        N76.0|Acute vaginitis|Genitourinary
        N92.6|Irregular menstruation, unspecified|Genitourinary
        N94.6|Dysmenorrhoea, unspecified|Genitourinary
        O21.0|Mild hyperemesis gravidarum|Pregnancy
        O80.9|Single spontaneous delivery, unspecified|Pregnancy
        R05|Cough|Symptoms
        R06.0|Dyspnoea|Symptoms
        R07.4|Chest pain, unspecified|Symptoms
        R10.4|Other and unspecified abdominal pain|Symptoms
        R11|Nausea and vomiting|Symptoms
        R42|Dizziness and giddiness|Symptoms
        R50.9|Fever, unspecified|Symptoms
        R51|Headache|Symptoms
        R53|Malaise and fatigue|Symptoms
        S93.4|Sprain and strain of ankle|Injury
        T14.1|Open wound of unspecified body region|Injury
        T78.4|Allergy, unspecified|Injury
        Z00.0|General medical examination|Encounter
        Z23|Need for immunization|Encounter
        Z34.9|Supervision of normal pregnancy, unspecified|Encounter
        """;

    private const string MedicineList = """
        Paracetamol||500 mg|Tablet|Oral
        Paracetamol||120 mg/5 ml|Syrup|Oral
        Ibuprofen||400 mg|Tablet|Oral
        Diclofenac sodium||50 mg|Tablet|Oral
        Aspirin||75 mg|Tablet|Oral
        Amoxicillin||500 mg|Capsule|Oral
        Amoxicillin + clavulanic acid||625 mg|Tablet|Oral
        Azithromycin||500 mg|Tablet|Oral
        Ciprofloxacin||500 mg|Tablet|Oral
        Cefixime||400 mg|Capsule|Oral
        Ceftriaxone||1 g|Injection|Intravenous
        Metronidazole||400 mg|Tablet|Oral
        Fluconazole||150 mg|Capsule|Oral
        Aciclovir||400 mg|Tablet|Oral
        Omeprazole||20 mg|Capsule|Oral
        Esomeprazole||40 mg|Tablet|Oral
        Domperidone||10 mg|Tablet|Oral
        Ondansetron||4 mg|Tablet|Oral
        Oral rehydration salts|||Sachet|Oral
        Loperamide||2 mg|Capsule|Oral
        Cetirizine||10 mg|Tablet|Oral
        Loratadine||10 mg|Tablet|Oral
        Montelukast||10 mg|Tablet|Oral
        Salbutamol||100 mcg/dose|Inhaler|Inhalation
        Budesonide||200 mcg/dose|Inhaler|Inhalation
        Prednisolone||5 mg|Tablet|Oral
        Metformin||500 mg|Tablet|Oral
        Glimepiride||2 mg|Tablet|Oral
        Amlodipine||5 mg|Tablet|Oral
        Losartan||50 mg|Tablet|Oral
        Atenolol||50 mg|Tablet|Oral
        Furosemide||40 mg|Tablet|Oral
        Atorvastatin||20 mg|Tablet|Oral
        Levothyroxine||50 mcg|Tablet|Oral
        Ferrous sulfate||200 mg|Tablet|Oral
        Folic acid||5 mg|Tablet|Oral
        Colecalciferol||1000 IU|Tablet|Oral
        Calcium carbonate||500 mg|Tablet|Oral
        Hydrocortisone||1%|Cream|Topical
        Mupirocin||2%|Ointment|Topical
        """;

    private const string Tests = """
        CBC-HB|Haemoglobin|Haematology|EDTA blood|g/dL|12|17
        CBC-WBC|White cell count|Haematology|EDTA blood|10^9/L|4|11
        CBC-PLT|Platelet count|Haematology|EDTA blood|10^9/L|150|400
        CBC-HCT|Haematocrit|Haematology|EDTA blood|%|36|50
        ESR|Erythrocyte sedimentation rate|Haematology|EDTA blood|mm/hr|0|20
        GLU-F|Glucose, fasting|Biochemistry|Fluoride plasma|mg/dL|70|99
        GLU-R|Glucose, random|Biochemistry|Fluoride plasma|mg/dL|70|140
        HBA1C|HbA1c|Biochemistry|EDTA blood|%|4|5.6
        CREA|Creatinine|Biochemistry|Serum|mg/dL|0.6|1.3
        UREA|Urea|Biochemistry|Serum|mg/dL|15|45
        URIC|Uric acid|Biochemistry|Serum|mg/dL|3.5|7.2
        NA|Sodium|Biochemistry|Serum|mmol/L|135|145
        K|Potassium|Biochemistry|Serum|mmol/L|3.5|5.1
        ALT|Alanine aminotransferase (ALT)|Biochemistry|Serum|U/L|0|45
        AST|Aspartate aminotransferase (AST)|Biochemistry|Serum|U/L|0|40
        BILI|Bilirubin, total|Biochemistry|Serum|mg/dL|0.2|1.2
        CHOL|Cholesterol, total|Lipids|Serum|mg/dL|0|200
        LDL|LDL cholesterol|Lipids|Serum|mg/dL|0|130
        HDL|HDL cholesterol|Lipids|Serum|mg/dL|40|
        TRIG|Triglycerides|Lipids|Serum|mg/dL|0|150
        TSH|Thyroid stimulating hormone|Hormones|Serum|mIU/L|0.4|4
        CRP|C-reactive protein|Immunology|Serum|mg/L|0|5
        VITD|Vitamin D (25-OH)|Hormones|Serum|ng/mL|30|100
        HBSAG|Hepatitis B surface antigen|Serology|Serum|||
        HCV|Hepatitis C antibody|Serology|Serum|||
        DENGUE|Dengue NS1 antigen|Serology|Serum|||
        MP|Malaria parasite|Microscopy|EDTA blood|||
        URINE|Urine routine examination|Microscopy|Urine|||
        CXR|Chest X-ray|Imaging||||
        USG-ABD|Ultrasound, abdomen|Imaging||||
        ECG|Electrocardiogram|Cardiology||||
        """;

    public static IEnumerable<Diagnosis> Diagnoses() => Rows(Icd).Select(c => new Diagnosis(c[0], c[1], c[2]));

    public static IEnumerable<Medicine> Medicines() => Rows(MedicineList).Select(c => new Medicine(c[0], null, c[^3], c[^2], c[^1], null));

    public static IEnumerable<LabTest> LabTests() => Rows(Tests).Select(c => new LabTest(c[0], c[1], c[2], c[3], c[4], Number(c[5]), Number(c[6])));

    public static LetterPad DefaultPad()
    {
        var (width, height, body, elements) = LetterPadJson.Standard();
        var pad = new LetterPad("Standard A4", width, height, body, elements);
        pad.SetDefault(true);
        return pad;
    }

    public static ClinicalTemplate General() => new(
        "General consultation",
        ClinicalTemplateKind.Consultation,
        null,
        """[{"key":"general","title":"General examination","fields":[{"key":"appearance","label":"General appearance","type":"text","required":false},{"key":"pallor","label":"Pallor","type":"yesno","required":false},{"key":"oedema","label":"Oedema","type":"yesno","required":false},{"key":"consciousness","label":"Consciousness","type":"choice","required":false,"options":["Alert","Responds to voice","Responds to pain","Unresponsive"]}]}]""");

    private static IEnumerable<string[]> Rows(string table) =>
        table.Split('\n', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries).Select(line => line.Split('|'));

    private static decimal? Number(string text) =>
        decimal.TryParse(text, System.Globalization.NumberStyles.Number, System.Globalization.CultureInfo.InvariantCulture, out var value) ? value : null;
}
