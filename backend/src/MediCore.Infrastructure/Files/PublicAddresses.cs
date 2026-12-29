using System.Net;
using System.Net.Http;
using System.Net.Sockets;
using Amazon.Runtime;

namespace MediCore.Infrastructure.Files;

/// <summary>
/// Whether an address is on the public internet (docs/26 §6): not this machine, a private or shared
/// network, a link-local address — where clouds keep their metadata service — or a reserved range.
/// </summary>
public static class PublicAddresses
{
    public static bool IsPublic(IPAddress address)
    {
        if (address.IsIPv4MappedToIPv6)
        {
            address = address.MapToIPv4();
        }

        if (IPAddress.IsLoopback(address))
        {
            return false;
        }

        var b = address.GetAddressBytes();
        if (address.AddressFamily == AddressFamily.InterNetwork)
        {
            return !(b[0] == 0                                     // "this" network
                || b[0] == 10                                      // private
                || b[0] == 127                                     // loopback
                || (b[0] == 100 && b[1] >= 64 && b[1] <= 127)      // carrier-grade NAT
                || (b[0] == 169 && b[1] == 254)                    // link-local, metadata services
                || (b[0] == 172 && b[1] >= 16 && b[1] <= 31)       // private
                || (b[0] == 192 && b[1] == 0 && b[2] == 0)         // IETF protocol assignments
                || (b[0] == 192 && b[1] == 168)                    // private
                || (b[0] == 198 && (b[1] == 18 || b[1] == 19))     // benchmarking
                || b[0] >= 224);                                   // multicast and reserved
        }

        if (address.AddressFamily == AddressFamily.InterNetworkV6)
        {
            return !(address.Equals(IPAddress.IPv6Any)
                || address.IsIPv6LinkLocal
                || address.IsIPv6SiteLocal
                || address.IsIPv6Multicast
                || (b[0] & 0xFE) == 0xFC);                         // unique local, fc00::/7
        }

        return false;
    }
}

/// <summary>
/// HTTP for a bucket whose address a customer typed: every connection is made to the addresses the
/// name resolves to at that moment, and only when all of them are public — so a name that resolves to
/// this server, or one that changes its answer between a check and a request, is never reached.
/// </summary>
internal sealed class PublicOnlyHttpClientFactory : HttpClientFactory
{
    public static readonly PublicOnlyHttpClientFactory Instance = new();

    public override HttpClient CreateHttpClient(IClientConfig clientConfig)
    {
        var handler = new SocketsHttpHandler
        {
            PooledConnectionLifetime = TimeSpan.FromMinutes(5),
            UseProxy = false,
            ConnectCallback = async (context, cancellationToken) =>
            {
                var host = context.DnsEndPoint.Host;
                var addresses = IPAddress.TryParse(host, out var literal)
                    ? [literal]
                    : await Dns.GetHostAddressesAsync(host, cancellationToken);
                if (addresses.Length == 0 || !addresses.All(PublicAddresses.IsPublic))
                {
                    throw new HttpRequestException($"{host} is not a public address. A clinic's own storage must be reachable on the internet.");
                }

                var socket = new Socket(SocketType.Stream, ProtocolType.Tcp) { NoDelay = true };
                try
                {
                    await socket.ConnectAsync(addresses, context.DnsEndPoint.Port, cancellationToken);
                    return new NetworkStream(socket, ownsSocket: true);
                }
                catch
                {
                    socket.Dispose();
                    throw;
                }
            },
        };

        return new HttpClient(handler) { Timeout = clientConfig.Timeout ?? TimeSpan.FromSeconds(100) };
    }

    public override bool UseSDKHttpClientCaching(IClientConfig clientConfig) => true;

    public override bool DisposeHttpClientsAfterUse(IClientConfig clientConfig) => false;

    public override string GetConfigUniqueString(IClientConfig clientConfig) => "medicore-public-only";
}
