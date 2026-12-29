using MediCore.Application.Common.Lookups;
using MediCore.Application.Common.Reports;
using MediCore.Application.Features.Catalogs;
using MediCore.Application.Features.Patients;
using MediCore.Application.Features.Settings;
using MediCore.Domain.Common;

namespace MediCore.Application.Features.Reports;

/// <summary>
/// <c>GET /api/reports/lookups/{kind}</c>: the Run dialog's pickers, one per parameter kind, for
/// anyone who may run a report that asks the question, whether or not they may open the list itself.
/// </summary>
public sealed class ReportLookupService(ReportsService reports, BranchService branches, DoctorService doctors, PatientService patients)
{
    public async Task<LookupResult> LookupAsync(string kind, LookupRequest request, CancellationToken cancellationToken = default)
    {
        Func<Task<LookupResult>> lookup = kind switch
        {
            ReportParameterKinds.Branch => () => branches.LookupAsync(request, cancellationToken),
            ReportParameterKinds.Doctor => () => doctors.LookupAsync(request, cancellationToken),
            ReportParameterKinds.Patient => () => patients.LookupAsync(request, cancellationToken),
            _ => throw new NotFoundException("There is no such list."),
        };

        await reports.RequireParameterKindAsync(kind, cancellationToken);
        return await lookup();
    }
}
