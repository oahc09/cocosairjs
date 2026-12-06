// Independent diffuse transport reference for the E12 static W0 diagnostic.
// Does not use AIR, a screen-space approximation, or the product concept image.
#include <algorithm>
#include <array>
#include <bit>
#include <charconv>
#include <cmath>
#include <cstdint>
#include <filesystem>
#include <fstream>
#include <iomanip>
#include <iostream>
#include <limits>
#include <stdexcept>
#include <string_view>
#include <vector>

namespace {
constexpr double pi = 3.14159265358979323846;
constexpr double eps = 1.e-5;
constexpr int width = 160, height = 160;
constexpr uint64_t legacy_seed = 20261127;
constexpr uint64_t seed_limit = uint64_t{1} << 31;
constexpr int max_replicate_spp = 4096;
// Seed / pixel / counter = 31 / 15 / 18 bits. The generator inputs are
// disjoint between seeded replicas and pixels, even at the largest budget.
constexpr int bounce_count = 9;
constexpr int wall_bounces = bounce_count - 1;
constexpr int pixel_bits = 15, counter_bits = 18, max_draws_per_sample = 2 + bounce_count * 4;
static_assert(width * height <= (1 << pixel_bits));
static_assert(max_replicate_spp * max_draws_per_sample < (1 << counter_bits));

struct V {
    double x{}, y{}, z{};
    constexpr V operator+(V b) const { return {x + b.x, y + b.y, z + b.z}; }
    constexpr V operator-(V b) const { return {x - b.x, y - b.y, z - b.z}; }
    constexpr V operator*(double k) const { return {x * k, y * k, z * k}; }
    constexpr V operator*(V b) const { return {x * b.x, y * b.y, z * b.z}; }
    double operator[](int i) const { return i == 0 ? x : i == 1 ? y : z; }
};
double dot(V a, V b) { return a.x * b.x + a.y * b.y + a.z * b.z; }
V cross(V a, V b) {
    return {a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x};
}
V unit(V a) { return a * (1 / std::sqrt(dot(a, a))); }

struct Random {
    uint64_t state;
    uint64_t stride = 0x9e3779b97f4a7c15ULL;
    double next() {
        // SplitMix64 mixer. Legacy mode retains the original Weyl sequence.
        uint64_t z = (state += stride);
        z = (z ^ (z >> 30)) * 0xbf58476d1ce4e5b9ULL;
        z = (z ^ (z >> 27)) * 0x94d049bb133111ebULL;
        return double((z ^ (z >> 31)) >> 11) * 0x1.0p-53;
    }
};
struct Ray { V p, d; };
struct Hit {
    double t = std::numeric_limits<double>::infinity();
    V n, reflectance;
    bool light = false;
    int face = -1;
};
constexpr V white{0.73, 0.73, 0.73};
constexpr V red{0.72, 0.07, 0.05};
constexpr V green{0.07, 0.66, 0.10};
constexpr V emission{14, 14, 14};
constexpr double light_y = 1.995, light_x = 0.26, light_z_min = -0.8, light_z_max = -0.24;

void plane(Hit& h, const Ray& r, int axis, double k, V n, V albedo, V minimum, V maximum, bool light = false) {
    if (std::abs(r.d[axis]) < eps) return;
    const double t = (k - r.p[axis]) / r.d[axis];
    if (t <= eps || t >= h.t) return;
    const V p = r.p + r.d * t;
    for (int i = 0; i < 3; ++i) {
        if (i != axis && (p[i] < minimum[i] || p[i] > maximum[i])) return;
    }
    h = {t, n, albedo, light};
}

Hit intersect(const Ray& r) {
    Hit h;
    constexpr V low{-1, 0, -2}, high{1, 2, 0};
    plane(h, r, 0, -1, {1, 0, 0}, red, low, high);
    plane(h, r, 0, 1, {-1, 0, 0}, green, low, high);
    plane(h, r, 1, 0, {0, 1, 0}, white, low, high);
    plane(h, r, 1, 2, {0, -1, 0}, white, low, high);
    plane(h, r, 2, -2, {0, 0, 1}, white, low, high);
    plane(h, r, 1, light_y, {0, -1, 0}, {}, {-light_x, 0, light_z_min}, {light_x, 0, light_z_max}, true);

    constexpr V a{0.22, 0, -1.59}, b{0.69, 0.93, -1.03};
    plane(h, r, 0, a.x, {-1, 0, 0}, white, a, b);
    plane(h, r, 0, b.x, {1, 0, 0}, white, a, b);
    plane(h, r, 1, b.y, {0, 1, 0}, white, a, b);
    plane(h, r, 2, a.z, {0, 0, -1}, white, a, b);
    plane(h, r, 2, b.z, {0, 0, 1}, white, a, b);
    constexpr V center{-0.42, 0.36, -0.69};
    constexpr double radius = 0.36;
    const V off = r.p - center;
    const double along = dot(off, r.d);
    const double d = along * along - dot(off, off) + radius * radius;
    if (d >= 0) {
        const double t = -along - std::sqrt(d);
        if (t > eps && t < h.t) h = {t, unit(off + r.d * t), white, false};
    }
    return h;
}

V sample_cosine(V n, Random& rng) {
    const double u = rng.next();
    const double angle = 2 * pi * rng.next();
    const V t = unit(cross(std::abs(n.y) < 0.9 ? V{0, 1, 0} : V{1, 0, 0}, n));
    const V b = cross(n, t);
    return unit(t * (std::sqrt(u) * std::cos(angle)) + b * (std::sqrt(u) * std::sin(angle)) +
                n * std::sqrt(1 - u));
}

using Intersector = Hit (*)(const Ray&);

V direct(V p, const Hit& h, Random& rng, Intersector hit = intersect) {
    const V light{(2 * rng.next() - 1) * light_x, light_y,
                  light_z_min + rng.next() * (light_z_max - light_z_min)};
    const V delta = light - p;
    const double dist2 = dot(delta, delta);
    const V d = unit(delta);
    const double geometry = dot(d, h.n) * d.y;
    if (dot(d, h.n) <= 0 || d.y <= 0) return {};
    const Hit shadow = hit({p, d});
    if (!shadow.light || std::abs(shadow.t - std::sqrt(dist2)) > 4 * eps) return {};
    constexpr double area = 2 * light_x * (light_z_max - light_z_min);
    return emission * h.reflectance * (geometry * area / (pi * dist2));
}

std::pair<V, V> sample(Ray r, Random& rng, int limit = bounce_count, bool visible_emitter = true,
                      Intersector hit = intersect) {
    V full{}, first{}, weight{1, 1, 1};
    // Surface-emitter hits after the eye segment are not counted: every diffuse
    // vertex already integrates the area light through next-event estimation.
    for (int bounce = 0; bounce < limit; ++bounce) {
        const Hit h = hit(r);
        if (!std::isfinite(h.t)) break;
        if (h.light) {
            if (visible_emitter && bounce == 0 && dot(h.n, r.d) < 0) return {emission, emission};
            break;
        }
        const V p = r.p + r.d * h.t + h.n * (4 * eps);
        const V surface = direct(p, h, rng, hit);
        if (bounce == 0) first = surface;
        full = full + weight * surface;
        weight = weight * h.reflectance;
        r = {p, sample_cosine(h.n, rng)};
    }
    return {full, first};
}

void save(const std::filesystem::path& out, const std::string& name, const std::vector<V>& pixels,
          int cols = width, int rows = height) {
    std::ofstream pfm(out / (name + ".pfm"), std::ios::binary);
    std::ofstream ppm(out / (name + ".ppm"), std::ios::binary);
    pfm.exceptions(std::ios::failbit | std::ios::badbit);
    ppm.exceptions(std::ios::failbit | std::ios::badbit);
    pfm << "PF\n" << cols << ' ' << rows << "\n"
        << (std::endian::native == std::endian::little ? "-1.0\n" : "1.0\n");
    ppm << "P6\n" << cols << ' ' << rows << "\n255\n";
    for (int y = rows - 1; y >= 0; --y) {
        for (int x = 0; x < cols; ++x) {
            V v = pixels[y * cols + x];
            const float data[3] = {float(v.x), float(v.y), float(v.z)};
            pfm.write(reinterpret_cast<const char*>(data), sizeof(data));
        }
    }
    for (V v : pixels) {
        for (int c = 0; c < 3; ++c) {
            const double l = std::clamp(v[c], 0.0, 1.0);
            const double s = l <= 0.0031308 ? 12.92 * l : 1.055 * std::pow(l, 1.0 / 2.4) - 0.055;
            ppm.put(static_cast<char>(std::lround(s * 255)));
        }
    }
}
// Export the irradiance divided by pi (diffuse radiance for unit albedo).
// Start after the first receiver bounce and exclude direct emitter hits. The
// runtime multiplies the receiver albedo once and supplies direct lighting.
void bake_back_wall(const std::filesystem::path& out, uint64_t seed, uint64_t budget) {
    constexpr int size = 32;
    static_assert(width * height + size * size <= (1 << pixel_bits));
    std::ofstream pfm(out / "back-wall-indirect.pfm", std::ios::binary);
    std::ofstream rgba(out / "back-wall-indirect.rgba", std::ios::binary);
    pfm.exceptions(std::ios::failbit | std::ios::badbit);
    rgba.exceptions(std::ios::failbit | std::ios::badbit);
    pfm << "PF\n" << size << ' ' << size << "\n"
        << (std::endian::native == std::endian::little ? "-1.0\n" : "1.0\n");
    const V n{0, 0, 1};
    // Both outputs are bottom-up: UV (0,0) maps to world (-1,0,-2).
    for (int y = 0; y < size; ++y) {
        for (int x = 0; x < size; ++x) {
            const auto i = width * height + y * size + x;
            Random rng{((seed << pixel_bits) | uint64_t(i)) << counter_bits, 1};
            const V p{2 * (x + 0.5) / size - 1, 2 * (y + 0.5) / size, -2 + 4 * eps};
            V indirect{};
            for (uint64_t s = 0; s < budget; ++s) {
                const Ray bounce{p, sample_cosine(n, rng)};
                indirect = indirect + sample(bounce, rng, wall_bounces, false).first;
            }
            indirect = indirect * (1.0 / double(budget));
            const float linear[3] = {float(indirect.x), float(indirect.y), float(indirect.z)};
            pfm.write(reinterpret_cast<const char*>(linear), sizeof(linear));
            for (int c = 0; c < 3; ++c) {
                const double v = indirect[c];
                if (!(v >= 0 && v <= 1)) throw std::runtime_error("Back-wall indirect exceeds linear UNORM range");
                rgba.put(static_cast<char>(std::lround(v * 255)));
            }
            rgba.put(static_cast<char>(255)); // No baked directional shadow in this diagnostic.
        }
    }
}
#include "cornell-room.inc"

uint64_t parse_uint(std::string_view arg) {
    uint64_t value{};
    const auto end = arg.data() + arg.size();
    const auto result = std::from_chars(arg.data(), end, value);
    if (result.ec != std::errc{} || result.ptr != end) throw std::runtime_error("Expected unsigned decimal");
    return value;
}
} // namespace

int main(int argc, char** argv) try {
    const bool wall = argc == 5 && std::string_view(argv[1]) == "--bake-wall";
    const bool room = argc == 5 && std::string_view(argv[1]) == "--bake-room";
    const bool product_checkpoint = argc == 5 && std::string_view(argv[1]) == "--bake-product-checkpoint";
    const bool product_contact = argc == 5 && std::string_view(argv[1]) == "--bake-product-contact";
    const bool product_presentation = product_contact || (argc == 5 && std::string_view(argv[1]) == "--bake-product-presentation");
    const bool product_resolved = product_presentation || (argc == 5 && std::string_view(argv[1]) == "--bake-product-resolved");
    const bool product = product_checkpoint || product_resolved || (argc == 5 && std::string_view(argv[1]) == "--bake-product");
    const bool bake = wall || room || product;
    if (argc != 2 && argc != 4 && !bake)
        throw std::runtime_error("usage: cornell-reference [--bake-wall | --bake-room | --bake-product | --bake-product-checkpoint | --bake-product-resolved | --bake-product-presentation | --bake-product-contact] NEW_OUTPUT_DIRECTORY [SEED MAX_SPP]");
    const bool replicate = argc >= 4;
    const uint64_t seed = replicate ? parse_uint(argv[bake ? 3 : 2]) : legacy_seed;
    const uint64_t budget = replicate ? parse_uint(argv[bake ? 4 : 3]) : 256;
    const bool valid_budget = product_checkpoint
        ? budget == 1 || budget == 16 || budget == 64 || budget == 256
        : budget >= 256 && budget <= max_replicate_spp;
    if (seed >= seed_limit || !valid_budget)
        throw std::runtime_error("Seed must be in [0, 2^31); sample budget in [256, 4096] or a product checkpoint of 1, 16, 64, 256");
    if (product_resolved && budget % 4 != 0) throw std::runtime_error("Product resolve requires complete four-sample strata");
    if ((room || product) && seed >= room_seed_limit) throw std::runtime_error("Room scene v1 seed must be in [0, 2^29)");
    std::vector<int> checkpoints{1, 16, 64, 256};
    if (budget > 256) checkpoints.push_back(static_cast<int>(budget));
    const std::filesystem::path out(argv[bake ? 2 : 1]);
    if (!std::filesystem::create_directory(out)) throw std::runtime_error("Output already exists");
    if (room || product) {
        bake_room(out, seed, budget, product, product_resolved, product_presentation, product_contact);
        return 0;
    }
    if (wall) {
        bake_back_wall(out, seed, budget);
        std::cout << "E12 32x32 back wall, seed " << seed << ", " << budget << " spp per texel, linear PF and RGBA8\n";
        return 0;
    }
    std::vector<std::vector<V>> images(checkpoints.size());
    for (auto& a : images) a.resize(width * height);
    std::vector<V> control(width * height);
    constexpr V eye{0, 1.03, 3.1};
    constexpr double half_fov_tan = 0.2867453858; // vertical FOV 32 degrees.
    for (int y = 0; y < height; ++y) {
        for (int x = 0; x < width; ++x) {
            const auto i = y * width + x;
            Random rng = replicate
                ? Random{((seed << pixel_bits) | uint64_t(i)) << counter_bits, 1}
                : Random{seed + uint64_t(i) * 0xd1342543de82ef95ULL};
            V full{}, first{};
            size_t next = 0;
            for (int s = 1; s <= checkpoints.back(); ++s) {
                const double dx = (2 * ((x + rng.next()) / width) - 1) * half_fov_tan;
                const double dy = (1 - 2 * ((y + rng.next()) / height)) * half_fov_tan;
                const auto [all, primary] = sample({eye, unit({dx, dy, -1})}, rng);
                full = full + all;
                first = first + primary;
                if (s == checkpoints[next]) images[next++][i] = full * (1.0 / s);
            }
            control[i] = first * (1.0 / checkpoints.back());
        }
    }
    for (size_t i = 0; i < checkpoints.size(); ++i) {
        save(out, "cornell-" + std::to_string(checkpoints[i]) + "spp", images[i]);
    }
    save(out, "cornell-direct-" + std::to_string(budget) + "spp", control);
    std::cout << "E12 static diagnostic: 160x160, seed " << seed
              << ", final " << budget << " spp, RGB32F and sRGB preview\n";
    return 0;
} catch (const std::exception& e) {
    std::cerr << e.what() << '\n';
    return 1;
}
