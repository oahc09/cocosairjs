// Independent analytic coverage reference for the E12 temporal product draft.
// Inputs are fixed by the recorded orthographic draft sequence. No AIR code or pixels are read.
#include <algorithm>
#include <array>
#include <bit>
#include <cmath>
#include <filesystem>
#include <fstream>
#include <iomanip>
#include <iostream>
#include <stdexcept>
#include <string>
#include <vector>

namespace {
constexpr int width = 1920;
constexpr int height = 1080;
constexpr int frames = 16;
constexpr int cut = 8;
constexpr double step = 0.01;
using Rgb = std::array<double, 3>;

struct Rect {
    double left, bottom, right, top;
    bool contains(double x, double y) const {
        return x > left && x < right && y > bottom && y < top;
    }
};

double linear(int value) {
    const double s = value / 255.0;
    return s <= 0.04045 ? s / 12.92 : std::pow((s + 0.055) / 1.055, 2.4);
}
Rgb color(int r, int g, int b) { return {linear(r), linear(g), linear(b)}; }

struct Cuts {
    std::array<double, 16> points{};
    int count = 2;
    explicit Cuts(double a, double b) { points[0] = a; points[1] = b; }
    void add(double value) {
        if (value > points[0] && value < points[1]) points[count++] = value;
    }
    void finish() { std::sort(points.begin(), points.begin() + count); }
};

void bounds(const Rect& rect, double x, double y, Cuts& xs, Cuts& ys) {
    if (rect.left < x + step && rect.right > x && rect.bottom < y + step && rect.top > y) {
        xs.add(rect.left);
        xs.add(rect.right);
        ys.add(rect.bottom);
        ys.add(rect.top);
    }
}
Rect centered(double x, double y, double w, double h) {
    return {x - w/2, y - h/2, x + w/2, y + h/2};
}

std::string stem(int frame) {
    return "frame-" + std::string(frame < 10 ? "00" : "0") + std::to_string(frame);
}
void raster(const std::filesystem::path& out, int frame, std::vector<unsigned char>& previous) {
    const double eyeX = frame < cut ? -.026 * frame : 1.15 - .016 * (frame - cut);
    const Rect a = centered(-4.4 + .48*frame, -.7, 1.7, 1.45);
    const Rect b = centered(4.1 - .41*frame, .9, 1.45, 1.65);
    const Rect lower = centered(0, -3.5, 17.3, .025);
    const Rect upper = centered(0, 3.5, 17.3, .025);
    const auto orange = color(246,141,46);
    const auto blue = color(39,163,247);
    const auto fence = color(172,184,209);
    const auto rails = color(159,169,192);
    const std::array<Rgb,4> tiles={color(75,43,41),color(114,82,80),color(44,72,49),color(83,111,88)};
    std::vector<float> pixels(width*height*3);
    std::vector<unsigned char> mask(width*height), revealed(width*height);
    for(int row=0;row<height;++row){
        const double y = .06 + (height/2 - row - 1)*step;
        for(int col=0;col<width;++col){
            const double x = eyeX+(col-width/2)*step;
            // At most one post intersects a pixel: the separation is .45 world units.
            const int postId=static_cast<int>(std::round((x+step/2)/.45));
            const Rect post=centered(postId*.45,0,.008,7);
            Cuts xs(x,x+step),ys(y,y+step);
            xs.add(std::floor(x+.5)+.5);
            ys.add(std::floor(y+.5)+.5);
            bounds(a,x,y,xs,ys); bounds(b,x,y,xs,ys);
            bounds(lower,x,y,xs,ys); bounds(upper,x,y,xs,ys);
            if(std::abs(postId)<=19)bounds(post,x,y,xs,ys);
            xs.finish();ys.finish();
            Rgb sum{};
            double foreground=0;
            for(int j=1;j<ys.count;++j)for(int i=1;i<xs.count;++i){
                const double u=(xs.points[i]+xs.points[i-1])/2;
                const double v=(ys.points[j]+ys.points[j-1])/2;
                const double coverage=(xs.points[i]-xs.points[i-1])*(ys.points[j]-ys.points[j-1])/(step*step);
                const Rgb* value;
                if(lower.contains(u,v)||upper.contains(u,v))value=&rails;
                else if(std::abs(postId)<=19&&post.contains(u,v))value=&fence;
                else if(b.contains(u,v)){value=&blue;foreground+=coverage;}
                else if(a.contains(u,v)){value=&orange;foreground+=coverage;}
                else{
                    const int tx=static_cast<int>(std::floor(u+.5)),ty=static_cast<int>(std::floor(v+.5));
                    value=&tiles[(tx>=0?2:0)+((tx+ty)%2!=0)];
                }
                for(int ch=0;ch<3;++ch)sum[ch]+=(*value)[ch]*coverage;
            }
            const int offset=row*width+col;
            for(int ch=0;ch<3;++ch)pixels[offset*3+ch]=static_cast<float>(sum[ch]);
            mask[offset]=foreground>=.5?255:0;
            revealed[offset]=(frame&&frame!=cut&&previous[offset]&&!mask[offset])?255:0;
        }
    }
    const auto name=stem(frame);
    std::ofstream pfm(out/(name+".pfm"),std::ios::binary);
    pfm << "PF\n" << width << ' ' << height << "\n-1.0\n";
    for(int row=height-1;row>=0;--row)
        pfm.write(reinterpret_cast<const char*>(pixels.data()+row*width*3),width*3*sizeof(float));
    if(!pfm)throw std::runtime_error("PFM write failed");
    for(const auto& [suffix,data]:std::array<std::pair<std::string,const std::vector<unsigned char>*>,2>{
            {{".movers.pgm",&mask},{".revealed.pgm",&revealed}}}){
        std::ofstream pgm(out/(name+suffix),std::ios::binary);
        pgm << "P5\n" << width << ' ' << height << "\n255\n";
        pgm.write(reinterpret_cast<const char*>(data->data()),data->size());
        if(!pgm)throw std::runtime_error("Mask write failed");
    }
    previous=std::move(mask);
    std::cout << name << " eye " << std::setprecision(8) << eyeX << '\n';
}
}

int main(int argc,char** argv) {
    try {
        if(argc!=2)throw std::runtime_error("Usage: e12-temporal-reference <new-directory>");
        static_assert(std::endian::native==std::endian::little);
        const std::filesystem::path out(argv[1]);
        if(!std::filesystem::create_directory(out))throw std::runtime_error("Reference already exists or parent missing");
        std::vector<unsigned char> previous(width*height);
        for(int frame=0;frame<frames;++frame)raster(out,frame,previous);
    } catch(const std::exception& error){
        std::cerr<<error.what()<<'\n';return 1;
    }
}
