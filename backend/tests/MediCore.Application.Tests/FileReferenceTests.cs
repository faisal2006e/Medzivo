using MediCore.Application.Common.Files;
using MediCore.Application.Features.Platform.Storage;

namespace MediCore.Application.Tests;

/// <summary>How a stored file is written down and found again (docs/26 §3).</summary>
public sealed class FileReferenceTests
{
    [Theory]
    [InlineData("products/0123abcd.png", FilePlace.Server, 0)]
    [InlineData("_c3/products/0123abcd.png", FilePlace.Connector, 3)]
    [InlineData("_s12/expenses/0123abcd.pdf", FilePlace.ClinicStore, 12)]
    public void A_reference_says_where_its_file_is_kept_and_reads_back_as_written(string value, FilePlace place, int placeId)
    {
        FileReference.TryParse(value, out var reference).ShouldBeTrue();
        reference.Place.ShouldBe(place);
        reference.PlaceId.ShouldBe(placeId);
        reference.ToString().ShouldBe(value);
        value.StartsWith(FileReference.StoredElsewhere, StringComparison.Ordinal).ShouldBe(place != FilePlace.Server);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("products")]
    [InlineData("products/../secret.png")]
    [InlineData("../products/a.png")]
    [InlineData("products/sub/a.png")]
    [InlineData("Products/a.png")]
    [InlineData("products/A.png")]
    [InlineData("products/a")]
    [InlineData("/products/a.png")]
    [InlineData("_c0/products/a.png")]
    [InlineData("_c01/products/a.png")]
    [InlineData("_c99999999999/products/a.png")]
    [InlineData("_c9999999999/products/a.png")]
    [InlineData("_x1/products/a.png")]
    [InlineData("_c1/_s1/products/a.png")]
    [InlineData("products\\a.png")]
    public void Anything_else_names_no_file(string? value) =>
        FileReference.TryParse(value, out _).ShouldBeFalse();

    [Fact]
    public void The_object_key_keeps_public_and_private_files_apart_under_the_clinics_folder()
    {
        FileReference.TryParse("_c3/products/0123abcd.png", out var reference).ShouldBeTrue();
        reference.ObjectKey("customers/demo", FileVisibility.Public).ShouldBe("customers/demo/media/products/0123abcd.png");
        reference.ObjectKey("customers/demo", FileVisibility.Private).ShouldBe("customers/demo/private/products/0123abcd.png");
        reference.ObjectKey(string.Empty, FileVisibility.Public).ShouldBe("media/products/0123abcd.png");
    }

    [Fact]
    public void A_moved_file_keeps_its_folder_and_name()
    {
        var moved = FileReference.OnServer("products", "0123abcd.png").MovedTo(FilePlace.ClinicStore, 2);
        moved.ToString().ShouldBe("_s2/products/0123abcd.png");
        Should.Throw<ArgumentOutOfRangeException>(() => FileReference.OnServer("products", "0123abcd.png").MovedTo(FilePlace.Connector, 0));
        Should.Throw<ArgumentException>(() => FileReference.OnServer("../up", "0123abcd.png"));
    }

    [Theory]
    [InlineData(" /customers/ ", "customers")]
    [InlineData("customers/clinics", "customers/clinics")]
    [InlineData("", "")]
    [InlineData("  ", "")]
    [InlineData("customers/../backups", null)]
    [InlineData("./customers", null)]
    [InlineData("customers//clinics", null)]
    [InlineData("customers\\clinics", null)]
    [InlineData("customers?x=1", null)]
    public void A_folder_is_written_one_way_and_never_climbs_out(string folder, string? expected) =>
        StorageFolders.Normalise(folder, 100).ShouldBe(expected);

    [Theory]
    [InlineData("https://minio.example.com/", "https://minio.example.com")]
    [InlineData(" http://10.0.0.5:9000 ", "http://10.0.0.5:9000")]
    [InlineData("https://minio.example.com/files", null)]
    [InlineData("https://minio.example.com/?x=1", null)]
    [InlineData("https://key:secret@minio.example.com", null)]
    [InlineData("ftp://minio.example.com", null)]
    [InlineData("minio.example.com", null)]
    public void A_service_address_is_a_host_and_nothing_after_it(string url, string? expected) =>
        StorageFolders.ServiceUrl(url).ShouldBe(expected);

    [Theory]
    [InlineData("medicore-prod", true)]
    [InlineData("files.example.com", true)]
    [InlineData("ab", false)]
    [InlineData("Not_A_Bucket", false)]
    [InlineData("-leading", false)]
    public void A_bucket_is_named_as_S3_names_buckets(string bucket, bool valid) =>
        StorageRules.BucketName().IsMatch(bucket).ShouldBe(valid);
}
