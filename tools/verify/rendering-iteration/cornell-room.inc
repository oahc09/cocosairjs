// Included inside the independent reference's anonymous namespace.
// Scene v1 is an engineering fixture, not a frozen product composition.
// Each face's U/V axes increase along the listed world axes.
struct RoomFace {
    std::string_view id;
    int axis, u, v;
    V n, lo, hi, albedo;
    V pivot{};
    double cos_yaw = 1, sin_yaw = 0;
};
constexpr std::array<RoomFace, 15> make_room_faces(bool product) {
    std::array<RoomFace, 15> f{};
    const V room_lo = product ? V{-1.20, 0, -2} : V{-1, 0, -2};
    const V room_hi = product ? V{1.20, 2, 0} : V{1, 2, 0};
    const double left = room_lo.x, right = room_hi.x;
    f[0] = {"left", 0, 2, 1, {1, 0, 0}, room_lo, {left, 2, 0}, red};
    f[1] = {"right", 0, 2, 1, {-1, 0, 0}, {right, 0, -2}, room_hi, green};
    f[2] = {"floor", 1, 0, 2, {0, 1, 0}, room_lo, {right, 0, 0}, white};
    f[3] = {"ceiling", 1, 0, 2, {0, -1, 0}, {left, 2, -2}, room_hi, white};
    f[4] = {"back", 2, 0, 1, {0, 0, 1}, room_lo, {right, 2, -2}, white};
    auto box = [&](int i, const std::array<std::string_view, 5>& id, V lo, V hi, double c, double sn) {
        f[i] = {id[0], 0, 2, 1, {-1, 0, 0}, lo, {lo.x, hi.y, hi.z}, white};
        f[i+1] = {id[1], 0, 2, 1, {1, 0, 0}, {hi.x, lo.y, lo.z}, hi, white};
        f[i+2] = {id[2], 1, 0, 2, {0, 1, 0}, {lo.x, hi.y, lo.z}, hi, white};
        f[i+3] = {id[3], 2, 0, 1, {0, 0, -1}, lo, {hi.x, hi.y, lo.z}, white};
        f[i+4] = {id[4], 2, 0, 1, {0, 0, 1}, {lo.x, lo.y, hi.z}, hi, white};
        for (int j=i; j<i+5; ++j) {
            f[j].pivot = (lo+hi)*0.5;
            f[j].cos_yaw = c;
            f[j].sin_yaw = sn;
        }
    };
    box(5, {"tall-left", "tall-right", "tall-top", "tall-back", "tall-front"},
        product ? V{0.19, 0, -1.57} : V{0.22, 0, -1.59},
        product ? V{0.77, 0.96, -0.99} : V{0.69, 0.93, -1.03},
        product ? 0.9659258262890683 : 1, product ? -0.25881904510252074 : 0);
    box(10, {"short-left", "short-right", "short-top", "short-back", "short-front"},
        product ? V{-0.91, 0, -0.98} : V{-0.73, 0, -0.98},
        product ? V{-0.20, 0.42, -0.30} : V{-0.17, 0.51, -0.43},
        product ? 0.9063077870366499 : 1, product ? 0.42261826174069944 : 0);
    return f;
}
constexpr auto room_faces = make_room_faces(false);
constexpr auto product_faces = make_room_faces(true);

V turn(V v, double c, double s) {return {c*v.x+s*v.z,v.y,-s*v.x+c*v.z};}
V face_point(const RoomFace& f,V p,bool to_world) {
    if (!f.sin_yaw) return p;
    return f.pivot+turn(p-f.pivot,f.cos_yaw,to_world?f.sin_yaw:-f.sin_yaw);
}
V face_normal(const RoomFace& f) {
    return f.sin_yaw?turn(f.n,f.cos_yaw,f.sin_yaw):f.n;
}

template<bool Product> Hit intersect_layout(const Ray& ray) {
    Hit h;
    const auto& faces = Product ? product_faces : room_faces;
    for (size_t i = 0; i < faces.size(); ++i) {
        const auto& f = faces[i];
        const double old = h.t;
        const Ray local = f.sin_yaw ? Ray{face_point(f,ray.p,false),turn(ray.d,f.cos_yaw,-f.sin_yaw)} : ray;
        plane(h, local, f.axis, f.lo[f.axis], face_normal(f), f.albedo, f.lo, f.hi);
        if (h.t < old) h.face = static_cast<int>(i);
    }
    plane(h, ray, 1, light_y, {0,-1,0}, {}, {-light_x,light_y,light_z_min},
          {light_x,light_y,light_z_max}, true);
    return h;
}

// v1 seed / pixel-or-texel / draw layout = 29 / 17 / 18. The room
// sampler is version-tagged by the tool mode, never mixed into legacy receipts.
constexpr int room_pixel_bits = 17;
constexpr int product_width=320, product_height=180, product_size=64;
constexpr int presentation_size=128;
constexpr int contact_floor_size=256;
// Preserve v1 indices and use an 18-bit slot field for the product fixture.
constexpr int room_slots = width*height + room_faces.size()*32*32;
// Separate fixtures are distinct sampling contracts, not replicas of one another.
constexpr int product_pixel_bits = 18;
constexpr int presentation_pixel_bits = 19;
static_assert(product_width*product_height + product_faces.size()*product_size*product_size < (1 << product_pixel_bits));
static_assert(product_width*product_height + product_faces.size()*presentation_size*presentation_size < (1 << presentation_pixel_bits));
static_assert(product_width*product_height + (product_faces.size()-1)*presentation_size*presentation_size
    + contact_floor_size*contact_floor_size < (1 << presentation_pixel_bits));
static_assert(room_slots < (1 << room_pixel_bits));
constexpr uint64_t room_seed_limit = uint64_t{1} << 29;
constexpr V room_eye{0, 1.03, 3.1};
constexpr double room_half_fov_tan = 0.2867453858;
Random room_rng(uint64_t seed, int slot, bool product, bool presentation_chart=false) {
    const int bits = presentation_chart ? presentation_pixel_bits : product ? product_pixel_bits : room_pixel_bits;
    return {((seed << bits) | uint64_t(slot)) << counter_bits, 1};
}

using Map = std::vector<V>;
using Maps = std::array<Map, room_faces.size()>;
using Pixel = std::array<uint8_t, 4>;
using Texture = std::vector<Pixel>;
using Textures = std::array<Texture, room_faces.size()>;

V texel_position(const RoomFace& f, double x, double y, int size) {
    std::array<double, 3> pos{f.lo.x, f.lo.y, f.lo.z};
    pos[f.u] += (f.hi[f.u]-f.lo[f.u])*(x+0.5)/size;
    pos[f.v] += (f.hi[f.v]-f.lo[f.v])*(y+0.5)/size;
    return face_point(f,{pos[0],pos[1],pos[2]},true) + face_normal(f)*(4*eps);
}
Textures encode_maps(const std::filesystem::path& out, const Maps& maps, const std::string& term, double scale) {
    Textures encoded{};
    for (size_t i=0; i<room_faces.size(); ++i) {
        std::ofstream stream(out / (std::string(room_faces[i].id) + "-" + term + ".rgba"), std::ios::binary);
        stream.exceptions(std::ios::failbit | std::ios::badbit);
        const auto texels=maps[i].size();
        encoded[i].resize(texels);
        for (size_t t=0; t<texels; ++t) {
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

V predict(const Ray& ray, const Hit& h, const Textures& maps, double scale,
          const std::array<int,15>& sizes, const std::array<RoomFace,15>& faces) {
    if (h.light) return dot(h.n,ray.d)<0 ? emission : V{};
    if (h.face<0) return {};
    const RoomFace& f=faces[h.face];
    const int size=sizes[h.face];
    const V p=face_point(f,ray.p+ray.d*h.t,false);
    auto uv=[&](int axis) {return std::clamp((p[axis]-f.lo[axis])/(f.hi[axis]-f.lo[axis])*size-0.5,
                                          0.0,double(size-1));};
    const double u=uv(f.u),v=uv(f.v);
    const auto& tex=maps[h.face];
    auto at=[&](int x,int y){
        const auto& rgb=tex[std::min(y,size-1)*size+std::min(x,size-1)];
        return V{double(rgb[0]),double(rgb[1]),double(rgb[2])};
    };
    const int x=int(u),y=int(v);
    const double a=u-x,b=v-y;
    const V low=at(x,y)*(1-a)+at(x+1,y)*a, high=at(x,y+1)*(1-a)+at(x+1,y+1)*a;
    return (low*(1-b)+high*b)*(scale/255)*f.albedo;
}

void resolve_smooth_diffuse(Map& values, int size) {
    const Map samples=values;
    for(int y=1;y<size-1;++y) for(int x=1;x<size-1;++x) {
        const int id=y*size+x;
        const auto center=samples[id];
        V sum=center*4;
        bool smooth=true;
        for(const int offset : {-1,1,-size,size}) {
            const V sample=samples[id+offset];
            const V delta=sample-center;
            // Keep high-contrast indirect boundaries intact. The symmetric
            // stencil leaves a locally linear radiance gradient unchanged.
            if (std::max({std::abs(delta.x),std::abs(delta.y),std::abs(delta.z)})>0.02) {
                smooth=false;break;
            }
            sum=sum+sample;
        }
        if(smooth) values[id]=sum*(1.0/8.0);
    }
}

void bake_room(const std::filesystem::path& out, uint64_t seed, uint64_t budget, bool product,
               bool resolve_texels, bool presentation, bool contact) {
    if (seed >= (presentation ? room_seed_limit / 4 : product ? room_seed_limit / 2 : room_seed_limit))
        throw std::runtime_error("Seed exceeds this scene's RNG layout");
    const auto& faces = product ? product_faces : room_faces;
    const auto cast = product ? intersect_layout<true> : intersect_layout<false>;
    const int w = product ? product_width : width, h = product ? product_height : height;
    const int base_size = presentation ? presentation_size : product ? product_size : 32;
    const V eye = product ? V{0,1.04,3.65} : room_eye;
    const double halfFov = product ? 0.295 : room_half_fov_tan;
    Maps direct_maps{}, indirect_maps{}, full_maps{};
    std::array<int,15> sizes{};
    double peak=0;
    int slot=w*h;
    for (size_t i=0; i<faces.size(); ++i) {
        const auto& f=faces[i];
        const int size=sizes[i]=contact&&std::string_view(f.id)=="floor"?contact_floor_size:base_size;
        const int texels=size*size;
        const V n = face_normal(f);
        const Hit surface{0, n, {1,1,1}, false};
        for (auto* maps : {&direct_maps,&indirect_maps,&full_maps}) (*maps)[i].resize(texels);
#ifdef _OPENMP
        #pragma omp parallel for reduction(max:peak)
#endif
        for (int t=0; t<texels; ++t) {
            Random rng=room_rng(seed,slot+t,product,presentation);
            const V p=texel_position(f,t%size,t/size,size);
            V primary{}, bounce{};
            for (uint64_t s=0; s<budget; ++s) {
                // Resolve the irradiance over the texel footprint, in four
                // equal strata, before encoding it into the original chart.
                const V position=resolve_texels
                    ? texel_position(f,t%size+((s&1)?0.25:-0.25),t/size+((s&2)?0.25:-0.25),size)
                    : p;
                primary=primary+direct(position,surface,rng,cast);
                bounce=bounce+sample({position,sample_cosine(n,rng)},rng,wall_bounces,false,cast).first;
            }
            direct_maps[i][t]=primary*(1.0/budget);
            indirect_maps[i][t]=bounce*(1.0/budget);
            const V sum=full_maps[i][t]=direct_maps[i][t]+indirect_maps[i][t];
            peak=std::max({peak,sum.x,sum.y,sum.z});
        }
        slot+=texels;
        const std::string_view id(f.id);
        if (contact && (id=="ceiling" || id=="tall-front")) {
            resolve_smooth_diffuse(indirect_maps[i],size);
            for(int t=0;t<texels;++t) full_maps[i][t]=direct_maps[i][t]+indirect_maps[i][t];
        }
    }
    if(contact) {
        peak=0;
        for(const auto& map : full_maps) for(const auto& texel : map) peak=std::max({peak,texel.x,texel.y,texel.z});
    }
    const double scale=std::max(1.0,std::ceil(peak));
    const auto direct_rgb=encode_maps(out,direct_maps,"direct",scale);
    const auto indirect_rgb=encode_maps(out,indirect_maps,"indirect",scale);
    const auto full_rgb=encode_maps(out,full_maps,"full",scale);
    std::ofstream manifest(out/"scene.json");
    manifest.exceptions(std::ios::failbit | std::ios::badbit);
    manifest<<std::setprecision(17);
    const auto vec=[&](V p){manifest<<'['<<p.x<<','<<p.y<<','<<p.z<<']';};
    manifest<<"{\n\"schema\":\""<<(product?"e12-cornell-product-v1":"e12-cornell-two-box-v1")<<"\",\"seed\":"<<seed<<",\"spp\":"<<budget
        <<",\"size\":"<<base_size<<",\"linearScale\":"<<scale<<",\"peak\":"<<peak
        <<",\"camera\":{\"width\":"<<w<<",\"height\":"<<h<<",\"eye\":";
    vec(eye);
    manifest<<",\"halfFovTan\":"<<halfFov<<"}";
    if (product) manifest<<",\"exposure\":1.75";
    if (resolve_texels) manifest<<",\"texelSampling\":\"2x2 equal-area footprint\"";
    if (presentation) manifest<<",\"assetRole\":\"presentation charts; numeric reference unchanged\"";
    if (contact) manifest<<",\"diffuseReconstruction\":\"bounded indirect filter on ceiling and tall-front\"";
    manifest<<",\"emitter\":{\"min\":";
    vec({-light_x,light_y,light_z_min});
    manifest<<",\"max\":"; vec({light_x,light_y,light_z_max});
    manifest<<",\"normal\":[0,-1,0],\"radiance\":"; vec(emission);
    manifest<<"},\"faces\":[\n";
    for (size_t i=0; i<faces.size(); ++i) {
        const auto& f=faces[i];
        manifest<<(i?",\n":"")<<"{\"id\":\""<<f.id<<"\",\"uAxis\":"<<f.u<<",\"vAxis\":"<<f.v<<",\"min\":";
        vec(f.lo); manifest<<",\"max\":"; vec(f.hi); manifest<<",\"normal\":"; vec(face_normal(f));
        manifest<<",\"albedo\":"; vec(f.albedo);
        if(sizes[i]!=base_size) manifest<<",\"chartSize\":"<<sizes[i];
        if (product && f.sin_yaw) {
            manifest<<",\"pivot\":"; vec(f.pivot);
            manifest<<",\"yawCos\":"<<f.cos_yaw<<",\"yawSin\":"<<f.sin_yaw;
        }
        manifest<<'}';
    }
    manifest<<"\n]}\n";
    std::vector<V> ref(w*h), only(w*h), recon(w*h), recon_direct(w*h), recon_indirect(w*h);
    std::vector<char> face_ids(w*h);
#ifdef _OPENMP
    #pragma omp parallel for
#endif
    for (int i=0; i<w*h; ++i) {
        const int x=i%w, y=i/w;
        Random rng=room_rng(seed,i,product);
        const auto ray=[&](double a,double b) {
            const double aspect = product ? double(w)/h : 1.0;
            return Ray{eye,unit({(2*(x+a)/w-1)*halfFov*aspect,
                       (1-2*(y+b)/h)*halfFov,-1})};
        };
        const Hit center=cast(ray(0.5,0.5));
        face_ids[i]=char(center.light?254:center.face<0?255:center.face); // Top-down; face index, emitter, or miss.
        recon[i]=predict(ray(0.5,0.5),center,full_rgb,scale,sizes,faces);
        recon_direct[i]=predict(ray(0.5,0.5),center,direct_rgb,scale,sizes,faces);
        recon_indirect[i]=predict(ray(0.5,0.5),center,indirect_rgb,scale,sizes,faces);
        for (uint64_t s=0; s<budget; ++s) {
            const double a=rng.next(),b=rng.next();
            const auto [full,direct]=sample(ray(a,b),rng,bounce_count,true,cast);
            ref[i]=ref[i]+full;
            only[i]=only[i]+direct;
        }
        ref[i]=ref[i]*(1.0/budget);
        only[i]=only[i]*(1.0/budget);
    }
    std::ofstream ids(out/"eye-center-face.u8",std::ios::binary);
    ids.exceptions(std::ios::failbit | std::ios::badbit);
    ids.write(face_ids.data(),static_cast<std::streamsize>(face_ids.size()));
    save(out,"eye-full",ref,w,h);
    save(out,"eye-direct",only,w,h);
    save(out,"chart-full-center",recon,w,h);
    save(out,"chart-direct-center",recon_direct,w,h);
    save(out,"chart-indirect-center",recon_indirect,w,h);
    std::cout<<"E12 Cornell room v1: "<<room_faces.size()<<" charts, "<<budget<<" spp, scale "<<scale<<"\n";
}
