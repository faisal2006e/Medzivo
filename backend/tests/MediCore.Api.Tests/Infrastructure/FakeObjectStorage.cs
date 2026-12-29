using System.Collections.Concurrent;
using MediCore.Application.Common.Abstractions;

namespace MediCore.Api.Tests.Infrastructure;

/// <summary>
/// Buckets kept in memory, in place of S3 (docs/26 §8): what each holds by key, every write in order,
/// and buckets told to refuse, to time out, or to keep what they may not delete.
/// </summary>
public sealed class FakeObjectStorage : IObjectStorage
{
    public sealed record StoredObject(string Bucket, string Key, byte[] Bytes, string ContentType, IReadOnlyDictionary<string, string> Metadata);

    /// <summary>What the buckets hold, by <c>{bucket}/{key}</c>.</summary>
    public ConcurrentDictionary<string, StoredObject> Objects { get; } = new(StringComparer.Ordinal);

    /// <summary>Every write's key, in order — a file sent twice appears twice.</summary>
    public ConcurrentQueue<string> Puts { get; } = new();

    public ConcurrentQueue<string> Deleted { get; } = new();

    /// <summary>Buckets that refuse everything, with the words a refusal comes back with.</summary>
    public ConcurrentDictionary<string, string> RefusingBuckets { get; } = new(StringComparer.Ordinal);

    /// <summary>Writes whose key contains this fail, as many times as <see cref="FailuresLeft"/> says.</summary>
    public string? FailKeyContaining { get; set; }

    public int FailuresLeft { get; set; }

    /// <summary>A failing write times out instead — as the SDK's HttpClient does, with a cancellation of its own.</summary>
    public bool FailByTimingOut { get; set; }

    /// <summary>Called as each write starts: what someone, or another server, does meanwhile.</summary>
    public Func<ObjectStorageTarget, string, Task>? OnPut { get; set; }

    /// <summary>Makes deletes fail, like keys without s3:DeleteObject.</summary>
    public bool RefuseDeletes { get; set; }

    /// <summary>The last target used — its secret decrypted.</summary>
    public ObjectStorageTarget? LastTarget { get; private set; }

    public void Reset()
    {
        Objects.Clear();
        Puts.Clear();
        Deleted.Clear();
        RefusingBuckets.Clear();
        FailKeyContaining = null;
        FailuresLeft = 0;
        FailByTimingOut = false;
        OnPut = null;
        RefuseDeletes = false;
    }

    /// <summary>The object at <paramref name="key"/> in <paramref name="bucket"/>; null when there is none.</summary>
    public StoredObject? Get(string bucket, string key) => Objects.GetValueOrDefault($"{bucket}/{key}");

    /// <summary>The bytes at <paramref name="key"/>, in whichever bucket holds it.</summary>
    public byte[] Bytes(string key) => Objects.Values.Single(o => o.Key == key).Bytes;

    public async Task PutAsync(ObjectStorageTarget target, string key, Stream content, string contentType, CancellationToken cancellationToken = default)
    {
        using var copy = new MemoryStream();
        await content.CopyToAsync(copy, cancellationToken);
        await StoreAsync(target, key, copy.ToArray(), contentType, new Dictionary<string, string>());
    }

    public async Task PutFileAsync(ObjectStorageTarget target, string key, string localFile, string contentType, IReadOnlyDictionary<string, string>? metadata = null, CancellationToken cancellationToken = default) =>
        await StoreAsync(target, key, await File.ReadAllBytesAsync(localFile, cancellationToken), contentType, metadata ?? new Dictionary<string, string>());

    public Task<ObjectContent?> GetAsync(ObjectStorageTarget target, string key, CancellationToken cancellationToken = default)
    {
        Check(target, key);
        return Task.FromResult(Get(target.Bucket, key) is { } stored
            ? new ObjectContent(new MemoryStream(stored.Bytes, writable: false), stored.Bytes.LongLength, stored.ContentType)
            : null);
    }

    public Task<long?> SizeAsync(ObjectStorageTarget target, string key, CancellationToken cancellationToken = default)
    {
        Check(target, key);
        return Task.FromResult(Get(target.Bucket, key)?.Bytes.LongLength);
    }

    public Task DeleteAsync(ObjectStorageTarget target, string key, CancellationToken cancellationToken = default)
    {
        Check(target, key);
        if (RefuseDeletes)
        {
            throw new ObjectStorageException($"The keys may not do this. They need s3:DeleteObject on arn:aws:s3:::{target.Bucket}/{key}.", accessDenied: true);
        }

        Objects.TryRemove($"{target.Bucket}/{key}", out _);
        Deleted.Enqueue(key);
        return Task.CompletedTask;
    }

    private async Task StoreAsync(ObjectStorageTarget target, string key, byte[] bytes, string contentType, IReadOnlyDictionary<string, string> metadata)
    {
        Check(target, key);
        if (OnPut is { } onPut)
        {
            await onPut(target, key);
        }

        if (FailKeyContaining is { } failing && key.Contains(failing, StringComparison.Ordinal) && FailuresLeft > 0)
        {
            FailuresLeft--;
            throw FailByTimingOut
                ? new TaskCanceledException("The request was canceled due to the configured HttpClient.Timeout of 100 seconds elapsing.", new TimeoutException())
                : new ObjectStorageException($"The storage service at {target.ServiceUrl ?? "AWS S3"} could not be reached: the connection was reset.");
        }

        Objects[$"{target.Bucket}/{key}"] = new StoredObject(target.Bucket, key, bytes, contentType, new Dictionary<string, string>(metadata));
        Puts.Enqueue(key);
    }

    private void Check(ObjectStorageTarget target, string key)
    {
        LastTarget = target;
        if (string.IsNullOrEmpty(key) || key.StartsWith('/') || key.Contains("//", StringComparison.Ordinal) || key.Split('/').Any(part => part is "." or ".."))
        {
            throw new InvalidOperationException($"An object key S3 would not take as meant: {key}");
        }

        if (RefusingBuckets.TryGetValue(target.Bucket, out var refusal))
        {
            throw new ObjectStorageException(refusal, accessDenied: refusal.StartsWith("The keys may not", StringComparison.Ordinal));
        }
    }
}
