from django.urls import path

from . import views

urlpatterns = [
    path('health', views.health),
    path('login', views.login),
    path('backup', views.backup),
]
