// Included inside the independent reference's anonymous namespace.
// Scene v1 is an engineering fixture, not a frozen product composition.
// Each face's U/V axes increase along the listed world axes.
struct RoomFace {
    std::string_view id;
    int axis, u, v;
    V n, lo, hi, albedo;
};
constexpr V room_lo{-1, 0, -2}, room_hi{1, 2, 0};
constexpr std::array<RoomFace, 15> room_faces = [] {
    std::array<RoomFace, 15> f{};
    f[0] = {"left", 0, 2, 1, {1, 0, 0}, room_lo, {-1, 2, 0}, red};
    f[1] = {"right", 0, 2, 1, {-1, 0, 0}, {1, 0, -2}, room_hi, green};
    f[2] = {"floor", 1, 0, 2, {0, 1, 0}, room_lo, {1, 0, 0}, white};
    f[3] = {"ceiling", 1, 0, 2, {0, -1, 0}, {-1, 2, -2}, room_hi, white};
    f[4] = {"back", 2, 0, 1, {0, 0, 1}, room_lo, {1, 2, -2}, white};
    auto box = [&](int i, const std::array<std::string_view, 5>& id, V lo, V hi) {
        f[i] = {id[0], 0, 2, 1, {-1, 0, 0}, lo, {lo.x, hi.y, hi.z}, white};
        f[i+1] = {id[1], 0, 2, 1, {1, 0, 0}, {hi.x, lo.y, lo.z}, hi, white};
        f[i+2] = {id[2], 1, 0, 2, {0, 1, 0}, {lo.x, hi.y, lo.z}, hi, white};
        f[i+3] = {id[3], 2, 0, 1, {0, 0, -1}, lo, {hi.x, hi.y, lo.z}, white};
        f[i+4] = {id[4], 2, 0, 1, {0, 0, 1}, {lo.x, lo.y, hi.z}, hi, white};
    };
    box(5, {"tall-left", "tall-right", "tall-top", "tall-back", "tall-front"},
        {0.22, 0, -1.59}, {0.69, 0.93, -1.03});
    box(10, {"short-left", "short-right", "short-top", "short-back", "short-front"},
        {-0.73, 0, -0.98}, {-0.17, 0.51, -0.43});
    return f;
}();

Hit intersect_room(const Ray& ray) {
    Hit h;
    for (size_t i = 0; i < room_faces.size(); ++i) {
        const auto& f = room_faces[i];
        const double old = h.t;
        plane(h, ray, f.axis, f.lo[f.axis], f.n, f.albedo, f.lo, f.hi);
        if (h.t < old) h.face = static_cast<int>(i);
    }
    plane(h, ray, 1, light_y, {0,-1,0}, {}, {-light_x,light_y,light_z_min},
          {light_x,light_y,light_z_max}, true);
    return h;
}

// v1 seed / pixel-or-texel / draw layout = 29 / 17 / 18. The room
// sampler is version-tagged by the tool mode, never mixed into legacy receipts.
constexpr int room_pixel_bits = 17;
constexpr int room_size = 32;
constexpr int room_texels = room_size * room_size;
constexpr int room_slots = width * height + room_faces.size() * room_texels;
static_assert(room_slots <= (1 << room_pixel_bits));
constexpr uint64_t room_seed_limit = uint64_t{1} << 29;
constexpr V room_eye{0, 1.03, 3.1};
constexpr double room_half_fov_tan = 0.2867453858;
Random room_rng(uint64_t seed, int slot) {
    return {((seed << room_pixel_bits) | uint64_t(slot)) << counter_bits, 1};
}

using Map = std::array<V, room_texels>;
using Maps = std::array<Map, room_faces.size()>;
using Pixel = std::array<uint8_t, 4>;
using Texture = std::array<Pixel, room_texels>;
using Textures = std::array<Texture, room_faces.size()>;

V texel_position(const RoomFace& f, int x, int y) {
    std::array<double, 3> pos{f.lo.x, f.lo.y, f.lo.z};
    pos[f.u] += (f.hi[f.u]-f.lo[f.u])*(x+0.5)/room_size;
    pos[f.v] += (f.hi[f.v]-f.lo[f.v])*(y+0.5)/room_size;
    return V{pos[0],pos[1],pos[2]} + f.n*(4*eps);
}
Textures encode_maps(const std::filesystem::path& out, const Maps& maps, const std::string& term, double scale) {
    Textures encoded{};
    for (size_t i=0; i<room_faces.size(); ++i) {
        std::ofstream stream(out / (std::string(room_faces[i].id) + "-" + term + ".rgba"), std::ios::binary);
        stream.exceptions(std::ios::failbit | std::ios::badbit);
        for (int t=0; t<room_texels; ++t) {
            auto& p=encoded[i][t];
            for (int c=0; c<3; ++c) {
                const double v=maps[i][t][c]/scale;
                if (!(v>=0 && v<=1)) throw std::runtime_error("Room map outside declared linear scale");
                p[c]=static_cast<uint8_t>(std::lround(v*255));
            }
            p[3]=255;
            stream.write(reinterpret_cast<const char*>(p.data()),p.size());
        }
    }
    return encoded;
}

V predict(const Ray& ray, const Hit& h, const Textures& maps, double scale) {
    if (h.light) return dot(h.n,ray.d)<0 ? emission : V{};
    if (h.face<0) return {};
    const RoomFace& f=room_faces[h.face];
    const V p=ray.p+ray.d*h.t;
    auto uv=[&](int axis) {return std::clamp((p[axis]-f.lo[axis])/(f.hi[axis]-f.lo[axis])*room_size-0.5,
                                          0.0,double(room_size-1));};
    const double u=uv(f.u),v=uv(f.v);
    const auto& tex=maps[h.face];
    auto at=[&](int x,int y){
        const auto& rgb=tex[std::min(y,room_size-1)*room_size+std::min(x,room_size-1)];
        return V{double(rgb[0]),double(rgb[1]),double(rgb[2])};
    };
    const int x=int(u),y=int(v);
    const double a=u-x,b=v-y;
    const V low=at(x,y)*(1-a)+at(x+1,y)*a, high=at(x,y+1)*(1-a)+at(x+1,y+1)*a;
    return (low*(1-b)+high*b)*(scale/255)*f.albedo;
}

void bake_room(const std::filesystem::path& out, uint64_t seed, uint64_t budget) {
    if (seed>=room_seed_limit) throw std::runtime_error("Room scene v1 seed must be in [0, 2^29)");
    Maps direct_maps{}, indirect_maps{}, full_maps{};
    double peak=0;
    for (size_t i=0; i<room_faces.size(); ++i) {
        const auto& f=room_faces[i];
        const Hit surface{0, f.n, {1,1,1}, false};
        for (int t=0; t<room_texels; ++t) {
            Random rng=room_rng(seed,width*height+static_cast<int>(i)*room_texels+t);
            const V p=texel_position(f,t%room_size,t/room_size);
            V primary{}, bounce{};
            for (uint64_t s=0; s<budget; ++s) {
                primary=primary+direct(p,surface,rng,intersect_room);
                bounce=bounce+sample({p,sample_cosine(f.n,rng)},rng,wall_bounces,false,intersect_room).first;
            }
            direct_maps[i][t]=primary*(1.0/budget);
            indirect_maps[i][t]=bounce*(1.0/budget);
            const V sum=full_maps[i][t]=direct_maps[i][t]+indirect_maps[i][t];
            peak=std::max({peak,sum.x,sum.y,sum.z});
        }
    }
    const double scale=std::max(1.0,std::ceil(peak));
    const auto direct_rgb=encode_maps(out,direct_maps,"direct",scale);
    const auto indirect_rgb=encode_maps(out,indirect_maps,"indirect",scale);
    const auto full_rgb=encode_maps(out,full_maps,"full",scale);
    std::ofstream manifest(out/"scene.json");
    manifest.exceptions(std::ios::failbit | std::ios::badbit);
    manifest<<std::setprecision(17);
    const auto vec=[&](V p){manifest<<'['<<p.x<<','<<p.y<<','<<p.z<<']';};
    manifest<<"{\n\"schema\":\"e12-cornell-two-box-v1\",\"seed\":"<<seed<<",\"spp\":"<<budget
        <<",\"size\":"<<room_size<<",\"linearScale\":"<<scale<<",\"peak\":"<<peak
        <<",\"camera\":{\"width\":"<<width<<",\"height\":"<<height<<",\"eye\":";
    vec(room_eye);
    manifest<<",\"halfFovTan\":"<<room_half_fov_tan<<"},\"emitter\":{\"min\":";
    vec({-light_x,light_y,light_z_min});
    manifest<<",\"max\":"; vec({light_x,light_y,light_z_max});
    manifest<<",\"normal\":[0,-1,0],\"radiance\":"; vec(emission);
    manifest<<"},\"faces\":[\n";
    for (size_t i=0; i<room_faces.size(); ++i) {
        const auto& f=room_faces[i];
        manifest<<(i?",\n":"")<<"{\"id\":\""<<f.id<<"\",\"uAxis\":"<<f.u<<",\"vAxis\":"<<f.v<<",\"min\":";
        vec(f.lo); manifest<<",\"max\":"; vec(f.hi); manifest<<",\"normal\":"; vec(f.n);
        manifest<<",\"albedo\":"; vec(f.albedo); manifest<<'}';
    }
    manifest<<"\n]}\n";
    std::vector<V> ref(width*height), only(width*height), recon(width*height), recon_direct(width*height), recon_indirect(width*height);
    std::ofstream ids(out/"eye-center-face.u8",std::ios::binary);
    ids.exceptions(std::ios::failbit | std::ios::badbit);
    for (int y=0; y<height; ++y) for (int x=0; x<width; ++x) {
        const int i=y*width+x;
        Random rng=room_rng(seed,i);
        const auto ray=[&](double a,double b) {
            return Ray{room_eye,unit({(2*(x+a)/width-1)*room_half_fov_tan,
                       (1-2*(y+b)/height)*room_half_fov_tan,-1})};
        };
        const Hit center=intersect_room(ray(0.5,0.5));
        ids.put(char(center.light?254:center.face<0?255:center.face)); // Top-down; face index, emitter, or miss.
        recon[i]=predict(ray(0.5,0.5),center,full_rgb,scale);
        recon_direct[i]=predict(ray(0.5,0.5),center,direct_rgb,scale);
        recon_indirect[i]=predict(ray(0.5,0.5),center,indirect_rgb,scale);
        for (uint64_t s=0; s<budget; ++s) {
            const double a=rng.next(),b=rng.next();
            const auto [full,direct]=sample(ray(a,b),rng,bounce_count,true,intersect_room);
            ref[i]=ref[i]+full;
            only[i]=only[i]+direct;
        }
        ref[i]=ref[i]*(1.0/budget);
        only[i]=only[i]*(1.0/budget);
    }
    save(out,"eye-full",ref);
    save(out,"eye-direct",only);
    save(out,"chart-full-center",recon);
    save(out,"chart-direct-center",recon_direct);
    save(out,"chart-indirect-center",recon_indirect);
    std::cout<<"E12 Cornell room v1: "<<room_faces.size()<<" charts, "<<budget<<" spp, scale "<<scale<<"\n";
}
