// Fixed layout, no markup or paths from input. One page per header/rows/footer.
#define _POSIX_C_SOURCE 200809L
#include <pango/pangocairo.h>
#include <cairo-pdf.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static cairo_status_t output(void *unused, const unsigned char *data, unsigned length) {
    (void)unused;
    return fwrite(data, 1, length, stdout) == length ? CAIRO_STATUS_SUCCESS : CAIRO_STATUS_WRITE_ERROR;
}

static char line[8192], *field[6];
static int read_fields(int count) {
    if (!fgets(line, sizeof line, stdin)) return 0;
    char *start = line;
    for (int i = 0; i < count; ++i) {
        char *end = strpbrk(start, "\t\n");
        if (!end || *end != (i == count-1 ? '\n' : '\t')) exit(2);
        field[i] = start;
        *end = 0;
        start = end + 1;
    }
    return 1;
}

static void color(cairo_t *cr, int rgb) {
    cairo_set_source_rgb(cr, (rgb >> 16)/255., ((rgb >> 8)&255)/255., (rgb&255)/255.);
}

static void band(cairo_t *cr, int y, int h, int rgb) {
    color(cr, rgb);
    cairo_rectangle(cr, 0, y, 1200, h);
    cairo_fill(cr);
}

static void label(cairo_t *cr, const char *s, int x, int y, int width, int size, int rgb) {
    PangoLayout *l = pango_cairo_create_layout(cr);
    PangoFontDescription *font = pango_font_description_from_string("DejaVu Sans");
    pango_font_description_set_absolute_size(font, size * PANGO_SCALE);
    pango_layout_set_font_description(l, font);
    pango_layout_set_text(l, s, -1);
    int w,h;
    pango_layout_get_pixel_size(l, &w, &h);
    double scale = w > width ? (double)width/w : 1.;
    cairo_save(cr);
    color(cr, rgb);
    cairo_translate(cr, x-w*scale/2, y-h/2.);
    cairo_scale(cr, scale, 1);
    pango_cairo_show_layout(cr, l);
    cairo_restore(cr);
    pango_font_description_free(font);
    g_object_unref(l);
}

int main(int argc, char **argv) {
    if (argc != 2) return 2;
    int pdf = !strcmp(argv[1], "pdf");
    cairo_surface_t *surface = pdf ? cairo_pdf_surface_create_for_stream(output, NULL, 600, 900) :
        cairo_image_surface_create(CAIRO_FORMAT_RGB24, 1200, 1800);
    cairo_t *cr = cairo_create(surface);
    if (pdf) cairo_scale(cr, .5, .5);
    int pages = 0;
    const int navy = 0x15334a, green = 0x00715f, blue = 0x205999;
    const int x[] = {82,235,530,836,1030,1154}, widths[] = {144,132,425,158,198,70};
    const char *headers[] = {"گیگابایت","عملیات","نام کاربری","ساعت ایران","تاریخ","ردیف"};
    while (read_fields(5)) {
        int n = atoi(field[0]);
        if (n < 1 || n > 25 || (pages && !pdf)) return 2;
        ++pages;
        int bottom = 216 + n*56;
        band(cr, 0, 1800, 0xffffff);
        band(cr, 0, 150, navy);
        label(cr, field[1], 1000, 43, 360, 40, 0xffffff);
        // A statement exceeding Telegram's caption limit precedes the detail pages.
        if (pdf && !strcmp(field[4], "summary")) {
            for (int i=0; i<n; ++i) {
                if (!read_fields(1)) return 2;
                int y = 160+i*64;
                if (i%2) band(cr, y, 64, 0xf0f5f8);
                label(cr, field[0], 600, y+32, 1120, 29, navy);
            }
            cairo_show_page(cr);
            continue;
        }
        label(cr, field[2], 392, 43, 730, 34, 0xffffff);
        label(cr, field[3], 842, 110, 680, 30, 0xb9f1e4);
        label(cr, field[4], 192, 110, 340, 26, 0xb9f1e4);
        band(cr, 150, 66, 0xd9e9ee);
        for (int j=0; j<6; ++j) label(cr, headers[j], x[j], 183, widths[j], 26, navy);
        for (int i=0; i<n; ++i) {
            if (!read_fields(6)) return 2;
            int y = 216+i*56;
            if (i%2) band(cr, y, 56, 0xf0f5f8);
            for (int j=0; j<6; ++j)
                label(cr, field[j], x[j], y+28, widths[j], 25,
                      j==1 ? (!strcmp(field[j],"ساخت") ? green : blue) : navy);
        }
        if (!read_fields(3)) return 2;
        band(cr, bottom, 60, 0xd9f4ed);
        label(cr, field[0], 600, bottom+30, 1120, 27, green);
        label(cr, field[1], 600, bottom+90, 1120, 26, navy);
        label(cr, field[2], 600, bottom+145, 1120, 30, navy);
        if (pdf) cairo_show_page(cr);
        else {
            cairo_surface_t *crop = cairo_surface_create_for_rectangle(surface, 0, 0, 1200, bottom+184);
            if (cairo_surface_write_to_png_stream(crop, output, NULL)) return 3;
            cairo_surface_destroy(crop);
        }
    }
    cairo_status_t status = cairo_status(cr);
    cairo_destroy(cr);
    cairo_surface_finish(surface);
    if (cairo_surface_status(surface)) status = CAIRO_STATUS_WRITE_ERROR;
    cairo_surface_destroy(surface);
    return !pages || status || ferror(stdin) || fflush(stdout);
}
