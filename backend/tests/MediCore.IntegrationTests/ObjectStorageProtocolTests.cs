using System.Collections.Concurrent;
using System.Net;
using System.Text;
using Amazon.Runtime;
using MediCore.Application.Common.Abstractions;
using MediCore.Domain.Common;
using MediCore.Infrastructure.Files;

namespace MediCore.IntegrationTests;

/// <summary>
/// How MediCore talks to S3 and to what speaks its API (docs/26 §2), against a small emulator of it:
/// MinIO at its own address with the bucket in the path, AWS at the bucket's own address in its region,
/// and each refusal said in words that name what is missing.
/// </summary>
public sealed class ObjectStorageProtocolTests : IDisposable
{
    private const string Key = "customers/demo/media/products/0123abcd.png";

    private readonly string _folder = Path.Combine(Path.GetTempPath(), "medicore-s3-protocol-tests", Guid.NewGuid().ToString("N"));

    public ObjectStorageProtocolTests() => Directory.CreateDirectory(_folder);

    public void Dispose() => Directory.Delete(_folder, recursive: true);

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private static readonly ObjectStorageTarget MinIO = new(ObjectStorageKind.S3Compatible, "http://minio.test:9000", null, "files", ForcePathStyle: true, "minio-key", "minio-secret");

    private static readonly ObjectStorageTarget Aws = new(ObjectStorageKind.AwsS3, null, "eu-west-2", "medicore-prod", ForcePathStyle: false, "AKIAEXAMPLE", "aws-secret");

    [Fact]
    public async Task S3_compatible_storage_is_reached_at_its_address_with_the_bucket_in_the_path_and_without_headers_it_may_refuse()
    {
        var s3 = new FakeS3();
        using var storage = new S3ObjectStorage(new Factory(s3));
        var picture = Encoding.UTF8.GetBytes("a picture of tea");

        using (var content = new MemoryStream(picture))
        {
            await storage.PutAsync(MinIO, Key, content, "image/png", Ct);
        }

        var put = s3.Requests.Single(r => r.Method == "PUT");
        put.Uri.ShouldBe($"http://minio.test:9000/files/{Key}");
        put.Headers["Authorization"].ShouldContain("Credential=minio-key/");
        put.Headers["Authorization"].ShouldContain("/us-east-1/s3/aws4_request");
        put.Headers.Keys.ShouldNotContain(h => h.StartsWith("x-amz-server-side-encryption", StringComparison.OrdinalIgnoreCase));
        put.Headers.Keys.ShouldNotContain(h => h.StartsWith("x-amz-checksum-", StringComparison.OrdinalIgnoreCase) || h.Equals("x-amz-sdk-checksum-algorithm", StringComparison.OrdinalIgnoreCase));
        s3.Objects[$"files/{Key}"].Bytes.ShouldBe(picture);
        s3.Objects[$"files/{Key}"].ContentType.ShouldBe("image/png");

        var read = (await storage.GetAsync(MinIO, Key, Ct)).ShouldNotBeNull();
        await using (read.Content)
        {
            using var copy = new MemoryStream();
            await read.Content.CopyToAsync(copy, Ct);
            copy.ToArray().ShouldBe(picture);
        }

        read.Length.ShouldBe(picture.Length);
        (await storage.SizeAsync(MinIO, Key, Ct)).ShouldBe(picture.Length);

        // Nothing there is an answer, not an error.
        (await storage.GetAsync(MinIO, "customers/demo/media/products/missing.png", Ct)).ShouldBeNull();
        (await storage.SizeAsync(MinIO, "customers/demo/media/products/missing.png", Ct)).ShouldBeNull();

        await storage.DeleteAsync(MinIO, Key, Ct);
        s3.Objects.ShouldNotContainKey($"files/{Key}");
        await storage.DeleteAsync(MinIO, Key, Ct);

        // A backup goes from its file, with its checksum beside it.
        var file = Path.Combine(_folder, "demo.bak");
        await File.WriteAllTextAsync(file, "backup of demo", Ct);
        await storage.PutFileAsync(MinIO, "backups/2026/09/demo.bak", file, "application/octet-stream", new Dictionary<string, string> { ["sha256"] = "abc123" }, Ct);
        s3.Requests.Last(r => r.Method == "PUT").Headers["x-amz-meta-sha256"].ShouldBe("abc123");
        s3.Objects["files/backups/2026/09/demo.bak"].Bytes.ShouldBe(Encoding.UTF8.GetBytes("backup of demo"));
    }

    [Fact]
    public async Task AWS_S3_is_reached_at_the_buckets_own_address_in_its_region_and_is_asked_to_encrypt()
    {
        var s3 = new FakeS3();
        using var storage = new S3ObjectStorage(new Factory(s3));
        var picture = Encoding.UTF8.GetBytes("a picture of coffee");

        using (var content = new MemoryStream(picture))
        {
            await storage.PutAsync(Aws, Key, content, "image/png", Ct);
        }

        var put = s3.Requests.Single(r => r.Method == "PUT");
        put.Uri.ShouldBe($"https://medicore-prod.s3.eu-west-2.amazonaws.com/{Key}");
        put.Headers["Authorization"].ShouldContain("Credential=AKIAEXAMPLE/");
        put.Headers["Authorization"].ShouldContain("/eu-west-2/s3/aws4_request");
        put.Headers["x-amz-server-side-encryption"].ShouldBe("AES256");
        s3.Objects[$"medicore-prod/{Key}"].Bytes.ShouldBe(picture);
    }

    [Fact]
    public async Task A_refusal_says_what_is_missing_rather_than_the_services_own_words()
    {
        var s3 = new FakeS3();
        using var storage = new S3ObjectStorage(new Factory(s3));

        async Task<ObjectStorageException> RefusedAsync(string code, Func<Task> action)
        {
            s3.RefuseWith = code;
            try
            {
                return await Should.ThrowAsync<ObjectStorageException>(action);
            }
            finally
            {
                s3.RefuseWith = null;
            }
        }

        Task PutAsync() => storage.PutAsync(MinIO, Key, new MemoryStream([1, 2, 3]), "image/png", Ct);

        var denied = await RefusedAsync("AccessDenied", PutAsync);
        denied.AccessDenied.ShouldBeTrue();
        denied.Message.ShouldBe("The keys may not do this. They need s3:PutObject on arn:aws:s3:::files/customers/demo/media/products/*.");

        var deleteDenied = await RefusedAsync("AccessDenied", () => storage.DeleteAsync(MinIO, Key, Ct));
        deleteDenied.AccessDenied.ShouldBeTrue();
        deleteDenied.Message.ShouldContain("s3:DeleteObject");

        (await RefusedAsync("NoSuchBucket", PutAsync)).Message.ShouldBe("There is no bucket named files.");
        (await RefusedAsync("NoSuchBucket", () => storage.GetAsync(MinIO, Key, Ct))).Message.ShouldBe("There is no bucket named files.");
        (await RefusedAsync("InvalidAccessKeyId", PutAsync)).Message.ShouldBe("The access key ID is not one the service knows.");
        (await RefusedAsync("SignatureDoesNotMatch", PutAsync)).Message.ShouldBe("The secret access key does not go with the access key ID.");
        (await RefusedAsync("NoSuchBucket", PutAsync)).AccessDenied.ShouldBeFalse();

        s3.Unreachable = true;
        (await Should.ThrowAsync<ObjectStorageException>(PutAsync)).Message.ShouldStartWith("The storage service at http://minio.test:9000 could not be reached");
    }

    [Fact]
    public async Task A_bucket_a_customer_typed_is_never_reached_at_this_server_or_its_network()
    {
        using var storage = new S3ObjectStorage();
        foreach (var address in new[] { "http://127.0.0.1:9", "http://10.0.0.5:9000", "http://169.254.169.254", "http://[::1]:9", "http://localhost:9" })
        {
            var target = new ObjectStorageTarget(ObjectStorageKind.S3Compatible, address, null, "files", ForcePathStyle: true, "clinic-key", "clinic-secret", PublicOnly: true);
            var refused = await Should.ThrowAsync<ObjectStorageException>(() => storage.PutAsync(target, Key, new MemoryStream([1, 2, 3]), "image/png", Ct));
            refused.Message.ShouldContain("is not a public address", customMessage: address);
        }
    }

    [Theory]
    [InlineData("8.8.8.8", true)]
    [InlineData("52.95.150.10", true)]
    [InlineData("2606:4700:4700::1111", true)]
    [InlineData("127.0.0.1", false)]
    [InlineData("10.1.2.3", false)]
    [InlineData("172.20.0.1", false)]
    [InlineData("192.168.1.10", false)]
    [InlineData("169.254.169.254", false)]
    [InlineData("100.64.0.1", false)]
    [InlineData("0.0.0.0", false)]
    [InlineData("224.0.0.1", false)]
    [InlineData("::1", false)]
    [InlineData("fe80::1", false)]
    [InlineData("fd00::1", false)]
    [InlineData("::ffff:10.0.0.1", false)]
    public void Only_addresses_on_the_internet_are_public(string address, bool isPublic) =>
        PublicAddresses.IsPublic(System.Net.IPAddress.Parse(address)).ShouldBe(isPublic);

    private sealed class Factory(HttpMessageHandler handler) : HttpClientFactory
    {
        public override HttpClient CreateHttpClient(IClientConfig clientConfig) => new(handler, disposeHandler: false);

        public override bool UseSDKHttpClientCaching(IClientConfig clientConfig) => false;

        public override bool DisposeHttpClientsAfterUse(IClientConfig clientConfig) => true;
    }

    private sealed record SeenRequest(string Method, string Uri, IReadOnlyDictionary<string, string> Headers);

    /// <summary>Enough of S3 for objects: PUT, GET, HEAD and DELETE, by path-style or virtual-hosted address, and its error documents.</summary>
    private sealed class FakeS3 : HttpMessageHandler
    {
        public ConcurrentDictionary<string, (byte[] Bytes, string? ContentType)> Objects { get; } = new(StringComparer.Ordinal);

        public ConcurrentQueue<SeenRequest> Requests { get; } = new();

        /// <summary>The error code every request is answered with while set.</summary>
        public string? RefuseWith { get; set; }

        public bool Unreachable { get; set; }

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            var headers = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            foreach (var (name, values) in request.Headers.Concat(request.Content?.Headers ?? Enumerable.Empty<KeyValuePair<string, IEnumerable<string>>>()))
            {
                headers[name] = string.Join(",", values);
            }

            Requests.Enqueue(new SeenRequest(request.Method.Method, request.RequestUri!.GetLeftPart(UriPartial.Path), headers));
            if (Unreachable)
            {
                throw new HttpRequestException("No connection could be made because the target machine actively refused it.");
            }

            var uri = request.RequestUri!;
            var path = Uri.UnescapeDataString(uri.AbsolutePath.TrimStart('/'));
            string bucket, key;
            if (uri.Host.EndsWith(".amazonaws.com", StringComparison.Ordinal))
            {
                bucket = uri.Host[..uri.Host.IndexOf(".s3.", StringComparison.Ordinal)];
                key = path;
            }
            else
            {
                bucket = path.Split('/', 2)[0];
                key = path.Split('/', 2) is [_, var rest] ? rest : string.Empty;
            }

            if (RefuseWith is { } code)
            {
                return Error(code == "NoSuchBucket" ? HttpStatusCode.NotFound : HttpStatusCode.Forbidden, code, request.Method == HttpMethod.Head);
            }

            var id = $"{bucket}/{key}";
            switch (request.Method.Method)
            {
                case "PUT":
                    var body = await request.Content!.ReadAsByteArrayAsync(cancellationToken);
                    if (headers.TryGetValue("x-amz-content-sha256", out var sha) && sha.StartsWith("STREAMING-", StringComparison.Ordinal))
                    {
                        body = Unchunk(body);
                    }

                    Objects[id] = (body, request.Content.Headers.ContentType?.ToString());
                    var ok = new HttpResponseMessage(HttpStatusCode.OK) { Content = new ByteArrayContent([]) };
                    ok.Headers.ETag = new System.Net.Http.Headers.EntityTagHeaderValue("\"0123456789abcdef\"");
                    return ok;
                case "GET" when Objects.TryGetValue(id, out var found):
                    var content = new ByteArrayContent(found.Bytes);
                    content.Headers.ContentType = found.ContentType is null ? null : System.Net.Http.Headers.MediaTypeHeaderValue.Parse(found.ContentType);
                    content.Headers.ContentLength = found.Bytes.Length;
                    return new HttpResponseMessage(HttpStatusCode.OK) { Content = content };
                case "HEAD" when Objects.TryGetValue(id, out var head):
                    var empty = new ByteArrayContent([]);
                    empty.Headers.ContentLength = head.Bytes.Length;
                    return new HttpResponseMessage(HttpStatusCode.OK) { Content = empty };
                case "GET" or "HEAD":
                    return Error(HttpStatusCode.NotFound, "NoSuchKey", request.Method == HttpMethod.Head);
                case "DELETE":
                    Objects.TryRemove(id, out _);
                    return new HttpResponseMessage(HttpStatusCode.NoContent);
                default:
                    return Error(HttpStatusCode.MethodNotAllowed, "MethodNotAllowed", false);
            }
        }

        private static HttpResponseMessage Error(HttpStatusCode status, string code, bool head) => new(status)
        {
            Content = head
                ? new ByteArrayContent([])
                : new StringContent($"<?xml version=\"1.0\" encoding=\"UTF-8\"?><Error><Code>{code}</Code><Message>{code}</Message><RequestId>1</RequestId><HostId>fake</HostId></Error>", Encoding.UTF8, "application/xml"),
        };

        /// <summary>The bytes of an aws-chunked body: <c>{size in hex}[;extensions]\r\n{bytes}\r\n</c>, to a chunk of size 0 and any trailer.</summary>
        private static byte[] Unchunk(byte[] body)
        {
            using var result = new MemoryStream();
            var position = 0;
            while (position < body.Length)
            {
                var lineEnd = IndexOf(body, "\r\n"u8, position);
                var header = Encoding.ASCII.GetString(body, position, lineEnd - position);
                var size = Convert.ToInt32(header.Split(';')[0], 16);
                position = lineEnd + 2;
                if (size == 0)
                {
                    break;
                }

                result.Write(body, position, size);
                position += size + 2;
            }

            return result.ToArray();
        }

        private static int IndexOf(byte[] haystack, ReadOnlySpan<byte> needle, int from)
        {
            var found = haystack.AsSpan(from).IndexOf(needle);
            return found < 0 ? throw new InvalidOperationException("A chunk without its line end.") : from + found;
        }
    }
}
